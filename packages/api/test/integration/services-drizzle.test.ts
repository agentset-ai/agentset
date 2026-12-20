/**
 * L4-07: the namespace, ingest job, document and search usage services on
 * Drizzle, against the slot's Postgres (P4 port checklist): keyset
 * pagination over ids that don't follow time, optional filters, the
 * transactions' atomicity, R8 (a missing row → NotFoundError → 404) and
 * writes that touch only their target row. CI runs it in UTC and in
 * Africa/Cairo (R7, R10).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createSeeder,
  flushWorkerRedis,
  getTestPool,
  seedDate,
  truncateAll,
} from "@agentset/test-utils";
import {
  installFakes,
  resetFakes,
  triggerRecorder,
  vercelFunctionsFake,
} from "@agentset/test-utils/fakes";
import { importForRegion } from "@agentset/test-utils/region";

const load = () =>
  importForRegion(
    "us",
    async () => {
      installFakes();
      const [
        pagination,
        documentsList,
        documentsGet,
        documentsDelete,
        jobsList,
        jobsGet,
        jobsCreate,
        jobsDelete,
        jobsReIngest,
        nsCache,
        nsCreate,
        nsCreateDemo,
        nsDelete,
        nsGet,
        nsList,
        nsUpdate,
        usage,
        errors,
        uniqueViolation,
        drizzle,
        client,
      ] = await Promise.all([
        import("../../src/services/pagination"),
        import("../../src/services/documents/list"),
        import("../../src/services/documents/get"),
        import("../../src/services/documents/delete"),
        import("../../src/services/ingest-jobs/list"),
        import("../../src/services/ingest-jobs/get"),
        import("../../src/services/ingest-jobs/create"),
        import("../../src/services/ingest-jobs/delete"),
        import("../../src/services/ingest-jobs/re-ingest"),
        import("../../src/services/namespaces/cache"),
        import("../../src/services/namespaces/create"),
        import("../../src/services/namespaces/create-demo"),
        import("../../src/services/namespaces/delete"),
        import("../../src/services/namespaces/get"),
        import("../../src/services/namespaces/list"),
        import("../../src/services/namespaces/update"),
        import("../../src/usage"),
        import("../../src/errors"),
        import("../../src/services/unique-violation"),
        import("@agentset/db/drizzle"),
        import("@agentset/db/client"),
      ]);
      return {
        ...pagination,
        ...documentsList,
        ...documentsGet,
        ...documentsDelete,
        ...jobsList,
        ...jobsGet,
        ...jobsCreate,
        ...jobsDelete,
        ...jobsReIngest,
        ...nsCache,
        ...nsCreate,
        ...nsCreateDemo,
        ...nsDelete,
        ...nsGet,
        ...nsList,
        ...nsUpdate,
        ...usage,
        errors,
        isUniqueViolation: uniqueViolation.isUniqueViolation,
        NotFoundError: drizzle.NotFoundError,
        prisma: client.db,
      };
    },
    { env: "harness" },
  );

type Services = Awaited<ReturnType<typeof load>>;

const sql = async <T extends object>(text: string, values: unknown[] = []) =>
  (await getTestPool().query<T>(text, values)).rows;

const ORG = "orgsvc";
const OTHER_ORG = "orgother";
const NS = "nssvc";
const OTHER_NS = "nsother";
const JOB = "jobsvc";
const OTHER_JOB = "jobother";

/**
 * Ids that don't follow time (like cuids): sorting by id alone gives
 * another order than createdAt, so a dropped createdAt condition shows.
 * d03, d07 and d11 share one createdAt (the id tie-break).
 */
const DOCS = [
  { id: "d05", minute: 1 },
  { id: "d11", minute: 2 },
  { id: "d03", minute: 2 },
  { id: "d07", minute: 2 },
  { id: "d01", minute: 3 },
  { id: "d09", minute: 4 },
  { id: "d02", minute: 5 },
  { id: "d10", minute: 6 },
  { id: "d04", minute: 7 },
  { id: "d08", minute: 8 },
  { id: "d06", minute: 9 },
] as const;

const expectedOrder = (order: "asc" | "desc") => {
  const ids = [...DOCS]
    .sort((a, b) => a.minute - b.minute || (a.id < b.id ? -1 : 1))
    .map((d) => d.id);
  return order === "desc" ? ids.reverse() : ids;
};

/** Two organizations, a namespace each, a job each and DOCS in NS. */
const seedWorld = async () => {
  const seed = createSeeder();
  await seed.organization({ id: ORG, slug: "svc" });
  await seed.organization({ id: OTHER_ORG, slug: "other" });
  await seed.namespace({ id: NS, organizationId: ORG, slug: "docs" });
  await seed.namespace({
    id: OTHER_NS,
    organizationId: OTHER_ORG,
    slug: "docs",
  });
  await seed.ingestJob({ id: JOB, namespaceId: NS, tenantId: "t1" });
  await seed.ingestJob({ id: OTHER_JOB, namespaceId: OTHER_NS });
  for (const [index, doc] of DOCS.entries()) {
    await seed.document({
      id: doc.id,
      namespaceId: NS,
      ingestJobId: JOB,
      tenantId: index % 3 === 0 ? "t1" : index % 3 === 1 ? "t2" : null,
      status: index % 2 === 0 ? "COMPLETED" : "FAILED",
      createdAt: seedDate(doc.minute),
      updatedAt: seedDate(doc.minute),
    });
  }
  await seed.document({
    id: "dother",
    namespaceId: OTHER_NS,
    ingestJobId: OTHER_JOB,
  });
};

/** Every row of a table as text (timestamps unaffected by the process zone). */
const snapshot = async (table: string) =>
  Object.fromEntries(
    (
      await sql<{ id: string; row: unknown }>(
        `SELECT id, to_jsonb(t)::text AS row FROM "${table}" t ORDER BY id`,
      )
    ).map(({ id, row }) => [id, row]),
  );

/** Ids whose row changed between two snapshots. */
const changedIds = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) =>
  Object.keys(after)
    .filter((id) => before[id] !== after[id])
    .sort();

const counters = async () => ({
  namespaces: await sql<{ id: string; totalIngestJobs: number }>(
    `SELECT id, "totalIngestJobs" FROM namespace ORDER BY id`,
  ),
  organizations: await sql<{
    id: string;
    totalIngestJobs: number;
    totalNamespaces: number;
    searchUsage: number;
  }>(
    `SELECT id, "totalIngestJobs", "totalNamespaces", "searchUsage"
       FROM organization ORDER BY id`,
  ),
});

const pageInput = (
  overrides: {
    cursor?: string;
    cursorDirection?: "forward" | "backward";
    perPage?: number;
    order?: "asc" | "desc";
    statuses?: ("COMPLETED" | "FAILED" | "QUEUED")[];
    ingestJobId?: string;
  } = {},
) => ({
  cursorDirection: "forward" as const,
  perPage: 3,
  order: "desc" as const,
  orderBy: "createdAt" as const,
  ...overrides,
});

let svc: Services;

beforeAll(async () => {
  svc = await load();
});

afterAll(async () => {
  await vercelFunctionsFake.drain();
  await svc.prisma.$disconnect();
});

beforeEach(async () => {
  await vercelFunctionsFake.drain();
  await truncateAll();
  await flushWorkerRedis();
  resetFakes();
  await seedWorld();
});

describe("document pagination (R2 on the Date cursor)", () => {
  /** Follows nextCursor to the end; returns the ids in visit order. */
  const walk = async (order: "asc" | "desc") => {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const input = pageInput({ order, ...(cursor && { cursor }) });
      const rows = await svc.listDocuments({
        namespaceId: NS,
        tenantId: undefined,
        query: input,
      });
      const { records, pagination } = svc.paginateResults(input, rows);
      seen.push(...records.map((r) => r.id));
      if (!pagination.nextCursor) return seen;
      cursor = pagination.nextCursor;
    }
    throw new Error("pagination did not end");
  };

  it.each(["desc", "asc"] as const)(
    "walks every document once, ties by id (%s)",
    async (order) => {
      expect(await walk(order)).toEqual(expectedOrder(order));
    },
  );

  it("pages back from a cursor in the requested order", async () => {
    const order = expectedOrder("desc");
    const forward = pageInput();
    const first = svc.paginateResults(
      forward,
      await svc.listDocuments({
        namespaceId: NS,
        tenantId: undefined,
        query: forward,
      }),
    );
    const secondInput = pageInput({ cursor: first.pagination.nextCursor! });
    const second = svc.paginateResults(
      secondInput,
      await svc.listDocuments({
        namespaceId: NS,
        tenantId: undefined,
        query: secondInput,
      }),
    );
    expect(second.records.map((r) => r.id)).toEqual(order.slice(3, 6));

    const backInput = pageInput({
      cursor: second.pagination.prevCursor!,
      cursorDirection: "backward",
    });
    const back = svc.paginateResults(
      backInput,
      await svc.listDocuments({
        namespaceId: NS,
        tenantId: undefined,
        query: backInput,
      }),
    );
    expect(back.records.map((r) => r.id)).toEqual(order.slice(0, 3));
  });

  it("accepts a prefixed id in the cursor", async () => {
    const order = expectedOrder("desc");
    const tie = DOCS.find((d) => d.id === "d11")!;
    const cursor = Buffer.from(
      `doc_d11:${seedDate(tie.minute).getTime()}`,
    ).toString("base64");
    const rows = await svc.listDocuments({
      namespaceId: NS,
      tenantId: undefined,
      query: pageInput({ cursor, perPage: 20 }),
    });
    expect(rows.map((r) => r.id)).toEqual(
      order.slice(order.indexOf("d11") + 1),
    );
  });
});

describe("list filters (R1: optional filters)", () => {
  const list = (
    tenantId: string | undefined,
    query: Parameters<typeof pageInput>[0] = {},
  ) =>
    svc.listDocuments({
      namespaceId: NS,
      tenantId,
      query: pageInput({ perPage: 50, ...query }),
    });

  it("lists every tenant's documents of the namespace without a tenant", async () => {
    expect((await list(undefined)).map((d) => d.id)).toEqual(
      expectedOrder("desc"),
    );
  });

  it("lists one tenant's documents with a tenant (not untenanted ones)", async () => {
    const rows = await list("t1");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((d) => d.tenantId === "t1")).toBe(true);
  });

  it("filters by status only when statuses are given", async () => {
    expect(await list(undefined, { statuses: [] })).toHaveLength(DOCS.length);
    const failed = await list(undefined, { statuses: ["FAILED"] });
    expect(failed.length).toBeGreaterThan(0);
    expect(failed.every((d) => d.status === "FAILED")).toBe(true);
  });

  it("filters by ingest job, prefixed or not", async () => {
    await createSeeder().ingestJob({ id: "jobsvc2", namespaceId: NS });
    expect(await list(undefined, { ingestJobId: "job_jobsvc2" })).toEqual([]);
    expect(await list(undefined, { ingestJobId: `job_${JOB}` })).toHaveLength(
      DOCS.length,
    );
  });

  it("filters ingest jobs by tenant and status", async () => {
    const seed = createSeeder();
    await seed.ingestJob({ id: "jobq", namespaceId: NS, status: "QUEUED" });
    const listJobs = (
      tenantId: string | undefined,
      statuses?: ("COMPLETED" | "QUEUED")[],
    ) =>
      svc.listIngestJobs({
        namespaceId: NS,
        tenantId,
        query: pageInput({ perPage: 50, ...(statuses && { statuses }) }),
      });

    expect((await listJobs(undefined)).map((j) => j.id).sort()).toEqual(
      ["jobq", JOB].sort(),
    );
    expect((await listJobs("t1")).map((j) => j.id)).toEqual([JOB]);
    expect((await listJobs(undefined, ["QUEUED"])).map((j) => j.id)).toEqual([
      "jobq",
    ]);
    expect(await listJobs(undefined, [])).toHaveLength(2);
  });
});

describe("reads", () => {
  it("returns null, not undefined, for another namespace's rows", async () => {
    expect(
      await svc.getDocument({ documentId: "d01", namespaceId: OTHER_NS }),
    ).toBeNull();
    expect(
      await svc.getDocumentStatus({ documentId: "d01", namespaceId: OTHER_NS }),
    ).toBeNull();
    expect(
      await svc.getDocumentSource({ documentId: "d01", namespaceId: OTHER_NS }),
    ).toBeNull();
    expect(
      await svc.getIngestJob({ jobId: JOB, namespaceId: OTHER_NS }),
    ).toBeNull();
    expect(
      await svc.getIngestJobStatus({ jobId: JOB, namespaceId: OTHER_NS }),
    ).toBeNull();
  });

  it("selects only the asked columns", async () => {
    expect(
      await svc.getIngestJobStatus({ jobId: JOB, namespaceId: NS }),
    ).toEqual({ id: JOB, status: "COMPLETED" });
    expect(
      Object.keys(
        (await svc.getDocumentSource({ documentId: "d01", namespaceId: NS }))!,
      ),
    ).toEqual(["id", "name", "source"]);
  });

  it("reads a whole row with Dates", async () => {
    const doc = await svc.getDocument({ documentId: "d01", namespaceId: NS });
    expect(doc?.createdAt).toEqual(seedDate(3));
    expect(doc?.workflowRunsIds).toEqual([]);
  });

  it("finds ACTIVE namespaces by slug; any status takes the slug", async () => {
    await sql(`UPDATE namespace SET status = 'DELETING' WHERE id = $1`, [NS]);
    expect(
      await svc.getNamespaceBySlug({ organizationId: ORG, slug: "docs" }),
    ).toBeNull();
    expect(
      await svc.isNamespaceSlugTaken({ organizationId: ORG, slug: "docs" }),
    ).toBe(true);
    expect(
      await svc.isNamespaceSlugTaken({ organizationId: ORG, slug: "free" }),
    ).toBe(false);
    expect(
      (
        await svc.getNamespaceBySlug({
          organizationId: OTHER_ORG,
          slug: "docs",
        })
      )?.id,
    ).toBe(OTHER_NS);
  });

  it("lists the organization's ACTIVE namespaces both ways", async () => {
    const seed = createSeeder();
    await seed.namespace({
      id: "nsnewer",
      organizationId: ORG,
      slug: "newer",
      createdAt: seedDate(50),
    });
    await seed.namespace({
      id: "nsgone",
      organizationId: ORG,
      slug: "gone",
      status: "DELETING",
    });
    expect(
      (await svc.listNamespaces({ organizationId: ORG })).map((n) => n.id),
    ).toEqual([NS, "nsnewer"]);
    expect(
      (await svc.listDashboardNamespaces({ organizationId: ORG })).map(
        (n) => n.id,
      ),
    ).toEqual(["nsnewer", NS]);
  });

  it("tells whether the organization has an API key", async () => {
    const namespace = {
      organizationId: ORG,
      totalIngestJobs: 1,
      totalPlaygroundUsage: 0,
    };
    expect((await svc.getOnboardingStatus(namespace)).createApiKey).toBe(false);
    await createSeeder().organizationApiKey({ organizationId: ORG });
    expect(await svc.getOnboardingStatus(namespace)).toEqual({
      ingestDocuments: true,
      playground: false,
      createApiKey: true,
    });
  });

  it("caches the ACTIVE namespace with Dates; a missing one isn't cached", async () => {
    const cached = await svc.getCachedNamespace({
      namespaceId: NS,
      organizationId: ORG,
    });
    expect(cached?.createdAt).toBeInstanceOf(Date);
    expect(
      await svc.getCachedNamespace({
        namespaceId: NS,
        organizationId: OTHER_ORG,
      }),
    ).toBeNull();
    expect(
      await svc.getCachedNamespace({
        namespaceId: "nsmissing",
        organizationId: ORG,
      }),
    ).toBeNull();
  });
});

describe("ingest job creation (one transaction)", () => {
  const create = (externalId: string | null = null) =>
    svc.createIngestJob({
      plan: "pro",
      organizationId: ORG,
      namespaceId: NS,
      tenantId: "t9",
      data: {
        name: "Job",
        externalId,
        payload: { type: "TEXT", text: "Hello" },
      },
    });

  it("creates the job, counts it and records the run", async () => {
    const before = await counters();
    const job = await create("ext-1");

    expect(job).toMatchObject({
      namespaceId: NS,
      tenantId: "t9",
      status: "QUEUED",
      externalId: "ext-1",
      workflowRunsIds: [],
    });
    const after = await counters();
    expect(after.namespaces.find((n) => n.id === NS)!.totalIngestJobs).toBe(
      before.namespaces.find((n) => n.id === NS)!.totalIngestJobs + 1,
    );
    expect(after.organizations.find((o) => o.id === ORG)!.totalIngestJobs).toBe(
      before.organizations.find((o) => o.id === ORG)!.totalIngestJobs + 1,
    );
    // the other organization's counters stay
    expect(after.organizations.find((o) => o.id === OTHER_ORG)).toEqual(
      before.organizations.find((o) => o.id === OTHER_ORG),
    );
    const [row] = await sql<{ workflowRunsIds: string[] }>(
      `SELECT "workflowRunsIds" FROM ingest_job WHERE id = $1`,
      [job.id],
    );
    expect(row?.workflowRunsIds).toEqual([triggerRecorder.runs[0]!.runId]);
  });

  it("rolls the counters back on a duplicate external id", async () => {
    await create("ext-dup");
    const before = await counters();
    const jobs = await snapshot("ingest_job");

    const error = await create("ext-dup").catch((e: unknown) => e);

    expect(svc.isUniqueViolation(error)).toBe(true);
    expect(await counters()).toEqual(before);
    expect(await snapshot("ingest_job")).toEqual(jobs);
  });

  it("answers a namespace gone meanwhile with NotFoundError and writes nothing", async () => {
    await sql(`DELETE FROM namespace WHERE id = $1`, [NS]);
    const before = await counters();

    const error = await svc
      .createIngestJob({
        plan: "pro",
        organizationId: ORG,
        namespaceId: NS,
        data: {
          payload: { type: "TEXT", text: "Hello" },
        } as Parameters<typeof svc.createIngestJob>[0]["data"],
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(svc.NotFoundError);
    expect(svc.errors.toApiError(error)).toMatchObject({
      status: 404,
      error: {
        code: "not_found",
        message: "The requested resource was not found.",
      },
    });
    expect(await counters()).toEqual(before);
    expect(triggerRecorder.runs).toEqual([]);
  });
});

describe("namespace creation (one transaction)", () => {
  const totalNamespaces = async () =>
    (await counters()).organizations.find((o) => o.id === ORG)!.totalNamespaces;

  it("counts a dashboard namespace in the organization", async () => {
    const before = await totalNamespaces();
    const namespace = await svc.createNamespace({
      name: "New",
      slug: "new",
      organizationId: ORG,
      embeddingConfig: {
        provider: "MANAGED_OPENAI",
        model: "text-embedding-3-large",
      },
      vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
      dashboard: true,
    });
    expect(namespace).toMatchObject({
      slug: "new",
      organizationId: ORG,
      status: "ACTIVE",
      vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
    });
    expect(await totalNamespaces()).toBe(before + 1);
  });

  it("answers a taken slug with 409 and counts nothing", async () => {
    const before = await totalNamespaces();
    const namespaces = await snapshot("namespace");

    for (const dashboard of [true, false]) {
      const error = await svc
        .createNamespace({
          name: "Dup",
          slug: "docs",
          organizationId: ORG,
          dashboard,
        })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(svc.errors.AgentsetApiError);
      expect(error).toMatchObject({
        code: "conflict",
        message: 'The slug "docs" is already in use.',
      });
    }

    expect(await totalNamespaces()).toBe(before);
    expect(await snapshot("namespace")).toEqual(namespaces);
  });

  it("gives a demo namespace the first free slug and counts it", async () => {
    const templateId = "academic-research";
    await createSeeder().namespace({
      id: "nsdemo",
      organizationId: ORG,
      slug: templateId,
    });
    const before = await totalNamespaces();

    const namespace = await svc.createDemoNamespace({
      organizationId: ORG,
      plan: "pro",
      templateId,
    });

    expect(namespace).toMatchObject({
      slug: `${templateId}-2`,
      demoId: templateId,
      organizationId: ORG,
      embeddingConfig: {
        provider: "MANAGED_OPENAI",
        model: "text-embedding-3-large",
      },
    });
    expect(await totalNamespaces()).toBe(before + 1);
    expect(triggerRecorder.runs.map((r) => r.payload)).toEqual([
      { namespaceId: namespace.id, organizationId: ORG, templateId },
    ]);
  });

  it("counts nothing when the organization is gone", async () => {
    const namespaces = await snapshot("namespace");
    const error = await svc
      .createDemoNamespace({
        organizationId: "missing",
        plan: "pro",
        templateId: "academic-research",
      })
      .catch((e: unknown) => e);

    // the namespace's foreign key fails first, as with Prisma (a 500)
    expect(svc.errors.toApiError(error).status).toBe(500);
    expect(await snapshot("namespace")).toEqual(namespaces);
  });
});

describe("updates and deletes (R8, target row only)", () => {
  it("renames only the namespace; a taken slug → 409", async () => {
    const before = await snapshot("namespace");
    const updated = await svc.updateNamespace({
      namespace: { id: NS, organizationId: ORG },
      name: "Renamed",
    });
    expect(updated).toMatchObject({ id: NS, name: "Renamed", slug: "docs" });
    expect(changedIds(before, await snapshot("namespace"))).toEqual([NS]);

    await createSeeder().namespace({
      id: "nstaken",
      organizationId: ORG,
      slug: "taken",
    });
    await expect(
      svc.updateNamespace({
        namespace: { id: NS, organizationId: ORG },
        slug: "taken",
      }),
    ).rejects.toMatchObject({
      code: "conflict",
      message: 'The slug "taken" is already in use.',
    });
  });

  it("changes nothing, updatedAt included, without a name or slug", async () => {
    const before = await snapshot("namespace");
    const namespace = await svc.updateNamespace({
      namespace: { id: NS, organizationId: ORG },
      name: "",
    });
    expect(namespace).toMatchObject({ id: NS, updatedAt: seedDate(3) });
    expect(await snapshot("namespace")).toEqual(before);
  });

  it("marks only the namespace DELETING", async () => {
    const before = await snapshot("namespace");
    const namespace = await svc.deleteNamespace({ namespaceId: NS });
    expect(namespace).toMatchObject({ id: NS, status: "DELETING" });
    expect(changedIds(before, await snapshot("namespace"))).toEqual([NS]);
    expect(triggerRecorder.runs.map((r) => r.payload)).toEqual([
      { namespaceId: NS },
    ]);
  });

  it("queues only the document for deletion and records the run", async () => {
    const before = await snapshot("document");
    const document = await svc.deleteDocument({
      documentId: "d01",
      organizationId: ORG,
    });
    expect(document).toMatchObject({ id: "d01", status: "QUEUED_FOR_DELETE" });
    expect(changedIds(before, await snapshot("document"))).toEqual(["d01"]);
    const [row] = await sql<{ workflowRunsIds: string[] }>(
      `SELECT "workflowRunsIds" FROM document WHERE id = 'd01'`,
    );
    expect(row?.workflowRunsIds).toEqual([triggerRecorder.runs[0]!.runId]);
  });

  it("queues only the job for deletion, then for re-ingest", async () => {
    const before = await snapshot("ingest_job");
    const job = await svc.deleteIngestJob({ jobId: JOB, organizationId: ORG });
    expect(job).toMatchObject({ id: JOB, status: "QUEUED_FOR_DELETE" });
    expect(changedIds(before, await snapshot("ingest_job"))).toEqual([JOB]);

    await svc.reIngestJob({
      jobId: OTHER_JOB,
      organizationId: OTHER_ORG,
      plan: "pro",
    });
    const rows = await sql<{
      id: string;
      status: string;
      workflowRunsIds: string[];
    }>(`SELECT id, status, "workflowRunsIds" FROM ingest_job ORDER BY id`);
    expect(rows).toEqual([
      {
        id: OTHER_JOB,
        status: "QUEUED_FOR_RESYNC",
        workflowRunsIds: [triggerRecorder.runs[1]!.runId],
      },
      {
        id: JOB,
        status: "QUEUED_FOR_DELETE",
        workflowRunsIds: [triggerRecorder.runs[0]!.runId],
      },
    ]);
  });

  it.each([
    ["deleteNamespace", () => svc.deleteNamespace({ namespaceId: "missing" })],
    [
      "updateNamespace",
      () =>
        svc.updateNamespace({
          namespace: { id: "missing", organizationId: ORG },
          name: "x",
        }),
    ],
    [
      "updateNamespace (no change)",
      () =>
        svc.updateNamespace({
          namespace: { id: "missing", organizationId: ORG },
        }),
    ],
    [
      "deleteDocument",
      () => svc.deleteDocument({ documentId: "missing", organizationId: ORG }),
    ],
    [
      "deleteIngestJob",
      () => svc.deleteIngestJob({ jobId: "missing", organizationId: ORG }),
    ],
    [
      "reIngestJob",
      () =>
        svc.reIngestJob({ jobId: "missing", organizationId: ORG, plan: "pro" }),
    ],
  ])("%s: a missing row → NotFoundError → 404", async (_name, run) => {
    const error = await run().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(svc.NotFoundError);
    expect(svc.errors.toApiError(error)).toEqual({
      status: 404,
      error: {
        code: "not_found",
        message: "The requested resource was not found.",
        doc_url: expect.stringMatching(/\/api-reference\/errors#not-found$/),
      },
    });
  });
});

describe("search usage", () => {
  it("adds one search to the organization only, after the response", async () => {
    const before = await counters();
    svc.incrementOrganizationSearchUsage(ORG);
    await vercelFunctionsFake.drain();

    const after = await counters();
    expect(after.organizations.find((o) => o.id === ORG)!.searchUsage).toBe(
      before.organizations.find((o) => o.id === ORG)!.searchUsage + 1,
    );
    expect(after.organizations.find((o) => o.id === OTHER_ORG)).toEqual(
      before.organizations.find((o) => o.id === OTHER_ORG),
    );
    expect(vercelFunctionsFake.rejected).toEqual([]);
  });

  it("fails the background work for a missing organization", async () => {
    svc.incrementOrganizationSearchUsage("missing");
    await vercelFunctionsFake.drain();
    expect(vercelFunctionsFake.rejected).toEqual(["Organization not found"]);
  });
});
