/**
 * L2-11: the tRPC routers take namespace, ingest job and document ids with
 * or without their public prefix (`ns_`, `job_`, `doc_`), because features
 * moved to oRPC hand out prefixed ids while the rest of the dashboard
 * still calls tRPC. Every id input is checked from the router itself, and
 * each router resolves the same rows from either form (real Postgres and
 * Redis, external services faked). Webhook namespace ids are stored raw.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createSeeder, getTestPool } from "@agentset/test-utils";
import { s3Fake } from "@agentset/test-utils/fakes";

import type { ApiApp } from "../harness/api";
import { loadApiApp, resetState } from "../harness/api";

const loadRouter = async () => {
  const { createCallerFactory } = await import("@/server/api/trpc");
  const { appRouter } = await import("@/server/api/root");
  const { db } = await import("@agentset/db/client");
  return { appRouter, createCaller: createCallerFactory(appRouter), db };
};

type Modules = Awaited<ReturnType<typeof loadRouter>>;
type Caller = ReturnType<Modules["createCaller"]>;

const ORG = "idnormorg";
/** An admin, and no owner: createWebhook only emails an owner, with `after()`. */
const ADMIN = "idnormadmin";
const RAW = { ns: "idnormns", job: "idnormjob", doc: "idnormdoc" };
/** S3_BUCKET of the harness env. */
const BUCKET = "agentset-test";

type Form = "raw" | "prefixed";

const idsOf = (form: Form) =>
  form === "raw"
    ? { namespaceId: RAW.ns, jobId: RAW.job, documentId: RAW.doc }
    : {
        namespaceId: `ns_${RAW.ns}`,
        jobId: `job_${RAW.job}`,
        documentId: `doc_${RAW.doc}`,
      };

type Ids = ReturnType<typeof idsOf>;

const seedWorld = async (region: "us" | "eu") => {
  const seed = createSeeder();
  await seed.organization({ id: ORG, slug: ORG, plan: "pro" });
  await seed.user({ id: ADMIN, email: "admin@idnorm.example.test" });
  await seed.member({ organizationId: ORG, userId: ADMIN, role: "admin" });
  await seed.namespace({
    id: RAW.ns,
    organizationId: ORG,
    slug: RAW.ns,
    embeddingConfig: {
      provider: "MANAGED_OPENAI",
      model: "text-embedding-3-large",
    },
    vectorStoreConfig:
      region === "eu"
        ? {
            provider: "TURBOPUFFER",
            apiKey: "tpuf-idnorm-key",
            region: "aws-eu-central-1",
          }
        : { provider: "MANAGED_TURBOPUFFER" },
  });
  await seed.ingestJob({
    id: RAW.job,
    namespaceId: RAW.ns,
    status: "COMPLETED",
    config: { chunkSize: 512 },
  });
  await seed.document({
    id: RAW.doc,
    namespaceId: RAW.ns,
    ingestJobId: RAW.job,
    name: "idnorm.pdf",
    source: { type: "MANAGED_FILE", key: `namespaces/${RAW.ns}/idnorm.pdf` },
  });
  s3Fake.put(
    BUCKET,
    `namespaces/${RAW.ns}/documents/${RAW.doc}/chunks.json`,
    "[]",
    "application/json",
  );
  await seed.hosting({ namespaceId: RAW.ns, title: "Idnorm hosting" });
};

const rowStatus = async (table: string, id: string) =>
  (
    await getTestPool().query<{ status: string }>(
      `SELECT status FROM "${table}" WHERE id = $1`,
      [id],
    )
  ).rows[0]?.status;

const webhookNamespaceIds = async () =>
  (
    await getTestPool().query<{ namespaceId: string }>(
      `SELECT "namespaceId" FROM "NamespaceWebhook" ORDER BY "namespaceId"`,
    )
  ).rows.map((row) => row.namespaceId);

interface Case {
  name: string;
  call: (caller: Caller, ids: Ids) => Promise<unknown>;
  /** The call found the seeded rows; default: it resolved. */
  check?: (result: unknown) => void | Promise<void>;
}

const CASES: Case[] = [
  {
    name: "document.all",
    call: (c, { namespaceId, jobId }) =>
      c.document.all({ namespaceId, ingestJobId: jobId }),
    check: (result) =>
      expect(
        (result as { records: { id: string }[] }).records.map((d) => d.id),
      ).toEqual([RAW.doc]),
  },
  {
    name: "document.getFileDownloadUrl",
    call: (c, { namespaceId, documentId }) =>
      c.document.getFileDownloadUrl({ namespaceId, documentId }),
    check: (result) =>
      expect((result as { url: string }).url).toContain("idnorm.pdf"),
  },
  {
    name: "document.getChunksDownloadUrl",
    call: (c, { namespaceId, documentId }) =>
      c.document.getChunksDownloadUrl({ namespaceId, documentId }),
    check: (result) =>
      expect((result as { url: string }).url).toContain(
        `documents/${RAW.doc}/chunks.json`,
      ),
  },
  {
    name: "document.delete",
    call: (c, { namespaceId, documentId }) =>
      c.document.delete({ namespaceId, documentId }),
    check: async () =>
      expect(await rowStatus("document", RAW.doc)).toBe("QUEUED_FOR_DELETE"),
  },
  {
    name: "ingestJob.all",
    call: (c, { namespaceId }) => c.ingestJob.all({ namespaceId }),
    check: (result) =>
      expect(
        (result as { records: { id: string }[] }).records.map((j) => j.id),
      ).toEqual([RAW.job]),
  },
  {
    name: "ingestJob.getConfig",
    call: (c, { namespaceId, jobId }) =>
      c.ingestJob.getConfig({ namespaceId, jobId }),
    check: (result) => expect(result).toMatchObject({ chunkSize: 512 }),
  },
  {
    name: "ingestJob.ingest",
    call: (c, { namespaceId }) =>
      c.ingestJob.ingest({
        namespaceId,
        payload: { type: "TEXT", text: "Idnorm ingest" },
      }),
    check: (result) =>
      expect(result).toMatchObject({ namespaceId: RAW.ns, status: "QUEUED" }),
  },
  {
    name: "ingestJob.delete",
    call: (c, { namespaceId, jobId }) =>
      c.ingestJob.delete({ namespaceId, jobId }),
    check: async () =>
      expect(await rowStatus("ingest_job", RAW.job)).toBe("QUEUED_FOR_DELETE"),
  },
  {
    name: "ingestJob.reIngest",
    call: (c, { namespaceId, jobId }) =>
      c.ingestJob.reIngest({ namespaceId, jobId }),
    check: async () =>
      expect(await rowStatus("ingest_job", RAW.job)).toBe("QUEUED_FOR_RESYNC"),
  },
  {
    name: "hosting.get",
    call: (c, { namespaceId }) => c.hosting.get({ namespaceId }),
    check: (result) =>
      expect(result).toMatchObject({
        namespaceId: RAW.ns,
        title: "Idnorm hosting",
      }),
  },
  {
    name: "hosting.update",
    call: (c, { namespaceId }) =>
      c.hosting.update({ namespaceId, title: "Renamed" }),
    check: (result) => expect(result).toMatchObject({ title: "Renamed" }),
  },
  {
    name: "domain.checkStatus",
    // past the hosting lookup: the seeded hosting has no domain
    call: (c, { namespaceId }) =>
      c.domain.checkStatus({ namespaceId }).catch((error: unknown) => error),
    check: (result) =>
      expect(result).toMatchObject({
        code: "NOT_FOUND",
        message: "Domain not found",
      }),
  },
  {
    name: "search.search",
    call: (c, { namespaceId }) =>
      c.search.search({
        namespaceId,
        query: "idnorm",
        topK: 5,
        rerank: false,
        rerankModel: "cohere:rerank-v4.0-fast",
        rerankLimit: 5,
      }),
    check: (result) => expect(Array.isArray(result)).toBe(true),
  },
  {
    name: "upload.getPresignedUrls",
    call: (c, { namespaceId }) =>
      c.upload.getPresignedUrls({
        namespaceId,
        files: [
          { fileName: "idnorm.md", contentType: "text/markdown", fileSize: 16 },
        ],
      }),
    check: (result) =>
      expect((result as { key: string }[])[0]?.key).toContain(
        `namespaces/${RAW.ns}/`,
      ),
  },
  {
    name: "namespace.deleteNamespace",
    call: (c, { namespaceId }) => c.namespace.deleteNamespace({ namespaceId }),
    check: async (result) => {
      expect(result).toEqual({ success: true });
      expect(await rowStatus("namespace", RAW.ns)).toBe("DELETING");
    },
  },
  {
    name: "webhook.create",
    call: (c, { namespaceId }) =>
      c.webhook.create({
        organizationId: ORG,
        name: "Idnorm",
        url: "https://hooks.example.test/idnorm",
        triggers: ["document.ready"],
        namespaceIds: [namespaceId],
      }),
    check: async (result) => {
      expect(result).toMatchObject({ namespaceIds: [RAW.ns] });
      expect(await webhookNamespaceIds()).toEqual([RAW.ns]);
    },
  },
];

/** Input keys that hold a prefixed-id kind, and the prefix each takes. */
const ID_KEYS = {
  namespaceId: "ns_",
  jobId: "job_",
  ingestJobId: "job_",
  documentId: "doc_",
} as const;

interface ShapeSchema {
  shape?: Record<string, { parse: (value: unknown) => unknown }>;
}

for (const region of ["us", "eu"] as const) {
  describe(`tRPC id normalization (${region})`, () => {
    let app: ApiApp<Modules>;
    const caller = () =>
      app.modules.createCaller({
        db: app.modules.db,
        headers: new Headers(),
        session: {
          user: { id: ADMIN },
          session: { id: `session-${ADMIN}` },
        } as never,
      });

    beforeAll(async () => {
      app = await loadApiApp(region, loadRouter);
    });
    afterAll(() => app.dispose());

    beforeEach(async () => {
      await resetState();
      await seedWorld(region);
    });

    it("normalizes every namespace, job and document id input", () => {
      const procedures = app.modules.appRouter._def
        .procedures as unknown as Record<
        string,
        { _def: { inputs: ShapeSchema[] } }
      >;
      const checked: string[] = [];
      const failures: string[] = [];
      for (const [path, procedure] of Object.entries(procedures)) {
        for (const input of procedure._def.inputs) {
          for (const [key, field] of Object.entries(input.shape ?? {})) {
            if (key === "namespaceIds") {
              checked.push(`${path}.${key}`);
              const parsed = field.parse([`ns_${RAW.ns}`, RAW.ns]);
              if (JSON.stringify(parsed) !== JSON.stringify([RAW.ns, RAW.ns])) {
                failures.push(`${path}.${key}: ${JSON.stringify(parsed)}`);
              }
              continue;
            }
            const prefix = (ID_KEYS as Record<string, string | undefined>)[key];
            if (!prefix) continue;
            checked.push(`${path}.${key}`);
            for (const value of [`${prefix}abc`, "abc"]) {
              const parsed = field.parse(value);
              if (parsed !== "abc") {
                failures.push(`${path}.${key}: ${value} → ${String(parsed)}`);
              }
            }
          }
        }
      }

      expect(failures).toEqual([]);
      // every router with these ids (the list grows with a new procedure)
      expect(new Set(checked.map((p) => p.split(".")[0]))).toEqual(
        new Set([
          "document",
          "domain",
          "hosting",
          "ingestJob",
          "namespace",
          "search",
          "upload",
          "webhook",
        ]),
      );
      expect(checked.length).toBeGreaterThanOrEqual(25);
    });

    for (const form of ["raw", "prefixed"] as const) {
      it.each(CASES)(`$name resolves ${form} ids`, async ({ call, check }) => {
        const result = await call(caller(), idsOf(form));
        await check?.(result);
      });
    }

    it("stores raw namespace ids when a webhook is updated", async () => {
      const seed = createSeeder();
      await seed.webhook({ id: "idnormhook", organizationId: ORG });
      const updated = await caller().webhook.update({
        organizationId: ORG,
        webhookId: "idnormhook",
        namespaceIds: [`ns_${RAW.ns}`],
      });

      expect(updated).toMatchObject({ namespaceIds: [RAW.ns] });
      expect(await webhookNamespaceIds()).toEqual([RAW.ns]);
    });

    it("still answers NOT_FOUND for another namespace in either form", async () => {
      for (const namespaceId of ["ns_missing", "missing"]) {
        await expect(
          caller().ingestJob.all({ namespaceId }),
        ).rejects.toMatchObject({ code: "NOT_FOUND" });
      }
    });
  });
}
