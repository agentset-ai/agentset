/**
 * drizzle-orm 1.0.0-rc.6 RQBv2 semantics on the real schema (port of the
 * pre-port runtime suite): cursor pagination, optional filters, relation
 * filters, nested `with`, JSON containment, interactive transactions,
 * Postgres error mapping, and timestamps under the process TZ. CI runs this
 * in UTC and Africa/Cairo (R10); assertions hold in both.
 */
import {
  and,
  desc,
  DrizzleQueryError,
  EmptyFilter,
  eq,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getTestPool, truncateAll } from "@agentset/test-utils/pg";

import type { Db } from "../../src/drizzle/client";
import {
  arrayAppend,
  createDb,
  decrement,
  document,
  escapeLike,
  firstOrThrow,
  increment,
  ingestJob,
  isForeignKeyViolation,
  isUniqueViolation,
  member,
  namespace,
  namespaceWebhook,
  NotFoundError,
  opt,
  organization,
  pgCause,
  updateOrThrow,
  user,
  webhook,
} from "../../src/drizzle/client";

type SortOrder = "asc" | "desc";
type Status = "COMPLETED" | "QUEUED";

let db: Db;
let namespaceId: string;
let jobId: string;
let jobUpdatedAt: Date;

const BASE = Date.UTC(2026, 0, 1, 12, 0, 0, 0);
// ids deliberately NOT time-ordered (like cuid2), so a dropped createdAt
// condition shows up as a wrong page
const ID_PERM = [
  17, 3, 22, 9, 0, 14, 6, 20, 11, 1, 24, 8, 15, 4, 19, 12, 2, 23, 7, 16, 10, 5,
  21, 13, 18,
];
const statusOf = (i: number): Status => (i % 3 === 0 ? "COMPLETED" : "QUEUED");
const docs = ID_PERM.map((n, i) => ({
  id: `doc${String(n).padStart(2, "0")}`,
  tenantId: i % 2 ? "t1" : null,
  status: statusOf(i),
  completedAt: i % 3 === 0 ? new Date(BASE) : null,
  // 5 rows share createdAt (id tie-break); ms precision (timestamp(3))
  createdAt: new Date(BASE + (i < 5 ? 0 : i) * 1000 + 123),
}));
const docId = (i: number) => docs[i]!.id;

beforeAll(async () => {
  const pool = getTestPool();
  await truncateAll(pool);
  db = createDb(pool);

  await db.insert(organization).values([
    { id: "org1", name: "o", slug: "o" },
    { id: "org2", name: "o2", slug: "o2", webhookEnabled: true },
  ]);
  const [ns] = await db
    .insert(namespace)
    .values({ name: "n", slug: "n", organizationId: "org1" })
    .returning();
  namespaceId = ns!.id;
  const [job] = await db
    .insert(ingestJob)
    .values({ namespaceId, payload: { type: "TEXT", text: "x" } })
    .returning();
  jobId = job!.id;
  jobUpdatedAt = job!.updatedAt;

  await db.insert(document).values(
    docs.map((d, i) => ({
      ...d,
      namespaceId,
      ingestJobId: jobId,
      source: { type: "TEXT" as const, text: String(i) },
      totalPages: 2,
    })),
  );
});

afterAll(async () => {
  await truncateAll();
});

describe("schema defaults", () => {
  it("fills client-side ids, updatedAt and DB defaults like Prisma", async () => {
    const ns = await db.query.namespace.findFirst({
      where: { id: namespaceId },
    });
    expect(ns?.id).toMatch(/^c[a-z0-9]{24}$/);
    expect(ns?.updatedAt).toBeInstanceOf(Date);
    expect(Math.abs(ns!.createdAt.getTime() - Date.now())).toBeLessThan(60_000);
    expect(ns).toMatchObject({ status: "ACTIVE", totalPages: 0 });

    const job = await db.query.ingestJob.findFirst({ where: { id: jobId } });
    expect(job).toMatchObject({ status: "BACKLOG", workflowRunsIds: [] });
  });

  it("arrayAppend = Prisma { push } and $onUpdate bumps updatedAt", async () => {
    await db
      .update(ingestJob)
      .set({ workflowRunsIds: arrayAppend(ingestJob.workflowRunsIds, "run_1") })
      .where(eq(ingestJob.id, jobId));
    const job = await db.query.ingestJob.findFirst({
      where: { id: jobId },
      columns: { workflowRunsIds: true, updatedAt: true },
    });
    expect(job?.workflowRunsIds).toEqual(["run_1"]);
    expect(job!.updatedAt.getTime()).toBeGreaterThanOrEqual(
      jobUpdatedAt.getTime(),
    );
  });
});

describe("cursor pagination (port of services/pagination.ts)", () => {
  const flip = (o: SortOrder): SortOrder => (o === "desc" ? "asc" : "desc");
  const encodeCursor = (c: { id: string; createdAt: Date }) =>
    Buffer.from(`${c.id}:${c.createdAt.getTime()}`).toString("base64");
  const decodeCursor = (value: string) => {
    const [id, ms] = Buffer.from(value, "base64").toString("utf8").split(":");
    return { id: id!, createdAt: new Date(Number(ms)) };
  };
  interface PageInput {
    cursor?: string;
    cursorDirection?: "forward" | "backward";
    perPage: number;
  }

  const cursorWhere = (cursor: string, scan: SortOrder, naive: boolean) => {
    const op = scan === "desc" ? "lt" : "gt";
    const c = decodeCursor(cursor);
    // R2: `{ createdAt: <Date> }` is SILENTLY DROPPED by RQBv2 (a Date has
    // no own keys, so it reads as an empty operator object). The literal is
    // a type error; objects built at runtime get past tsc, hence the cast.
    const eqDate = naive
      ? (c.createdAt as unknown as { eq: Date })
      : { eq: c.createdAt };
    return {
      OR: [
        { createdAt: { [op]: c.createdAt } },
        { AND: [{ createdAt: eqDate }, { id: { [op]: c.id } }] },
      ],
    };
  };

  const listDocs = async (
    input: PageInput,
    order: SortOrder,
    {
      naive = false,
      tenantId,
      statuses,
    }: { naive?: boolean; tenantId?: string; statuses?: Status[] } = {},
  ) => {
    const scan = input.cursorDirection === "backward" ? flip(order) : order;
    const rows = await db.query.document.findMany({
      where: {
        // AND keeps the cursor's OR apart from caller filters
        AND: [
          {
            namespaceId,
            tenantId: opt(tenantId),
            status: statuses?.length ? { in: statuses } : EmptyFilter,
          },
          input.cursor ? cursorWhere(input.cursor, scan, naive) : {},
        ],
      },
      columns: { id: true, createdAt: true, tenantId: true, status: true },
      // object key order = ORDER BY order
      orderBy: { createdAt: scan, id: scan },
      limit: input.perPage + 1,
    });
    // today's paginateResults: reverse BEFORE slicing off the probe row
    let items =
      input.cursorDirection === "backward" ? [...rows].reverse() : rows;
    const hasMore = items.length > input.perPage;
    if (hasMore) items = items.slice(0, input.perPage);
    const first = items[0];
    const last = items.at(-1);
    return {
      records: items,
      rows,
      hasMore,
      nextCursor: hasMore && last ? encodeCursor(last) : null,
      prevCursor: first ? encodeCursor(first) : null,
    };
  };

  const expectedOrder = (order: SortOrder) => {
    const ids = [...docs]
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          (a.id < b.id ? -1 : 1),
      )
      .map((d) => d.id);
    return order === "desc" ? ids.reverse() : ids;
  };

  const walk = async (order: SortOrder, naive = false) => {
    const seen: string[] = [];
    const prevCursors: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 30; page++) {
      const result = await listDocs(
        cursor ? { cursor, perPage: 4 } : { perPage: 4 },
        order,
        { naive },
      );
      seen.push(...result.records.map((r) => r.id));
      if (result.prevCursor) prevCursors.push(result.prevCursor);
      if (!result.hasMore) return { seen, prevCursors, pages: page + 1 };
      cursor = result.nextCursor!;
    }
    return { seen, prevCursors, pages: 30 };
  };

  it.each(["desc", "asc"] as const)(
    "the naive Date-shorthand port is wrong (%s)",
    async (order) => {
      const { seen } = await walk(order, true);
      expect(seen).not.toEqual(expectedOrder(order));
    },
  );

  it.each(["desc", "asc"] as const)(
    "{ eq: Date } walks every row in order, ties included (%s)",
    async (order) => {
      const { seen } = await walk(order);
      expect(seen).toEqual(expectedOrder(order));
    },
  );

  it.each(["desc", "asc"] as const)(
    "backward page: today's off-by-one reproduced, slice-then-reverse fixes it (%s)",
    async (order) => {
      const expected = expectedOrder(order);
      const { prevCursors } = await walk(order);
      const cursor = prevCursors.at(-1)!;
      const index = expected.indexOf(decodeCursor(cursor).id);

      const back = await listDocs(
        { cursor, cursorDirection: "backward", perPage: 4 },
        order,
      );
      // pre-existing bug (B-7, L2-08), identical with Prisma
      expect(back.records.map((r) => r.id)).toEqual(
        expected.slice(index - 5, index - 1),
      );

      const fixed = back.rows.slice(0, 4).reverse();
      expect(fixed.map((r) => r.id)).toEqual(expected.slice(index - 4, index));
    },
  );

  it("core keyset or(lt, and(eq, lt)) on timestamp(3)", async () => {
    const createdAt = new Date(BASE + 123);
    const rows = await db
      .select({ id: document.id })
      .from(document)
      .where(
        and(
          eq(document.namespaceId, namespaceId),
          or(
            lt(document.createdAt, createdAt),
            and(eq(document.createdAt, createdAt), lt(document.id, "doc09")),
          ),
        ),
      )
      .orderBy(desc(document.createdAt), desc(document.id))
      .limit(5);
    // ties at BASE+123: doc17, doc03, doc22, doc09, doc00
    expect(rows.map((r) => r.id)).toEqual(["doc03", "doc00"]);
  });

  it("tenantId + status filters", async () => {
    const page = await listDocs({ perPage: 100 }, "desc", {
      tenantId: "t1",
      statuses: ["COMPLETED"],
    });
    expect(page.records.length).toBeGreaterThan(0);
    for (const row of page.records) {
      expect(row).toMatchObject({ tenantId: "t1", status: "COMPLETED" });
    }
  });
});

describe("optional and null filters (R1, R3, R5, R6)", () => {
  it("throws on `{ col: undefined }`; opt()/EmptyFilter skip the filter", async () => {
    const tenantId = undefined as string | undefined;
    await expect(
      db.query.document.findMany({
        where: { namespaceId, tenantId: tenantId as unknown as string },
      }),
    ).rejects.toThrow(/undefined/i);

    const viaCoalesce = await db.query.document.findMany({
      where: { namespaceId, tenantId: tenantId ?? EmptyFilter },
      columns: { id: true },
    });
    const viaOpt = await db.query.document.findMany({
      where: { namespaceId, tenantId: opt(tenantId) },
      columns: { id: true },
    });
    expect(viaCoalesce).toHaveLength(25);
    expect(viaOpt).toHaveLength(25);
  });

  it("{ isNull: true } = Prisma `null`; a literal null is not IS NULL", async () => {
    const nulls = await db.query.document.findMany({
      where: { namespaceId, tenantId: { isNull: true } },
      columns: { id: true },
    });
    expect(nulls).toHaveLength(13);

    const literal = db.query.document.findMany({
      where: { namespaceId, tenantId: null as unknown as string },
      columns: { id: true },
    });
    await expect(literal).rejects.toThrow();
  });

  it("operator-level EmptyFilter is skipped", async () => {
    const rows = await db.query.document.findMany({
      where: { namespaceId, createdAt: { gt: EmptyFilter } },
      columns: { id: true },
    });
    expect(rows).toHaveLength(25);
  });

  it("`rel: {}` is skipped; `rel: true` is EXISTS", async () => {
    const empty = await db.query.organization.findMany({
      where: { namespaces: {} },
      columns: { id: true },
    });
    const exists = await db.query.organization.findMany({
      where: { namespaces: true },
      columns: { id: true },
    });
    expect(empty).toHaveLength(2);
    expect(exists).toEqual([{ id: "org1" }]);
  });

  it("core: and(…, undefined) drops the term; eq(col, undefined) does not skip", async () => {
    const all = await db
      .select({ id: document.id })
      .from(document)
      .where(and(eq(document.namespaceId, namespaceId), undefined));
    expect(all).toHaveLength(25);

    const bound = await db
      .select({ id: document.id })
      .from(document)
      .where(eq(document.tenantId, undefined as unknown as string))
      .catch(() => "threw" as const);
    expect(bound === "threw" || bound.length === 0).toBe(true);
  });
});

describe("relations", () => {
  beforeAll(async () => {
    await db.insert(user).values({ id: "u1", name: "U", email: "u@x" });
    await db.insert(member).values({
      id: "m1",
      organizationId: "org1",
      userId: "u1",
      createdAt: new Date(),
    });
    await db.insert(webhook).values([
      {
        id: "wh_1",
        name: "w",
        url: "https://x.invalid",
        secret: "s",
        triggers: ["document.ready", "ingest_job.completed"],
        organizationId: "org2",
      },
      {
        id: "wh_2",
        name: "w2",
        url: "https://y.invalid",
        secret: "s",
        triggers: ["document.ready"],
        organizationId: "org2",
        disabledAt: new Date(),
      },
    ]);
    await db
      .insert(namespaceWebhook)
      .values({ namespaceId, webhookId: "wh_1" });
  });

  it("Prisma `members: { some: { userId } }` → `members: { userId }`", async () => {
    const org = await db.query.organization.findFirst({
      where: { members: { userId: "u1" } },
      columns: { id: true },
      orderBy: { createdAt: "desc" },
    });
    expect(org).toEqual({ id: "org1" });

    const none = await db.query.organization.findFirst({
      where: { members: { userId: "nobody" } },
      columns: { id: true },
    });
    expect(none).toBeUndefined();
  });

  it("to-one relation filter", async () => {
    const rows = await db.query.webhook.findMany({
      where: { organization: { webhookEnabled: true } },
      columns: { id: true },
      orderBy: { id: "asc" },
    });
    expect(rows).toEqual([{ id: "wh_1" }, { id: "wh_2" }]);
  });

  it("nested with + where + orderBy + limit; missing 1:1 is null", async () => {
    const org = await db.query.organization.findFirst({
      where: { id: "org1" },
      columns: { id: true },
      with: {
        namespaces: {
          columns: { id: true },
          limit: 1,
          with: {
            documents: {
              columns: { id: true },
              where: { status: "COMPLETED" },
              orderBy: { createdAt: "desc", id: "desc" },
              limit: 3,
            },
            hosting: { columns: { id: true } },
          },
        },
      },
    });
    const ns = org?.namespaces[0];
    expect(ns?.documents.map((d) => d.id)).toEqual([
      docId(24),
      docId(21),
      docId(18),
    ]);
    expect(ns?.hosting).toBeNull();
  });

  it("_count via extras subquery and db.$count", async () => {
    const ns = await db.query.namespace.findFirst({
      where: { id: namespaceId },
      columns: { id: true },
      extras: {
        documentsCount: (t) =>
          sql<number>`(select count(*)::int from ${document} where ${document.namespaceId} = ${t.id})`,
      },
    });
    expect(ns?.documentsCount).toBe(25);
    expect(
      await db.$count(document, eq(document.namespaceId, namespaceId)),
    ).toBe(25);
  });

  it("jsonb containment via RAW + disabled filter (port of get-webhooks)", async () => {
    const getWebhooks = (filter: { triggers?: string[]; disabled?: boolean }) =>
      db.query.webhook.findMany({
        where: {
          organizationId: "org2",
          ...(filter.triggers
            ? {
                RAW: (t) =>
                  sql`${t.triggers} @> ${JSON.stringify(filter.triggers)}::jsonb`,
              }
            : {}),
          ...(filter.disabled !== undefined
            ? {
                disabledAt: filter.disabled
                  ? { isNotNull: true }
                  : { isNull: true },
              }
            : {}),
        },
        columns: { id: true, triggers: true },
        with: { namespaces: { columns: { namespaceId: true } } },
        orderBy: { id: "asc" },
      });

    const completed = await getWebhooks({ triggers: ["ingest_job.completed"] });
    expect(completed.map((w) => w.id)).toEqual(["wh_1"]);
    expect(completed[0]?.namespaces).toEqual([{ namespaceId }]);
    expect(Array.isArray(completed[0]?.triggers)).toBe(true);
    expect(
      (await getWebhooks({ triggers: ["document.ready"] })).map((w) => w.id),
    ).toEqual(["wh_1", "wh_2"]);
    expect(
      (
        await getWebhooks({ triggers: ["document.ready"], disabled: false })
      ).map((w) => w.id),
    ).toEqual(["wh_1"]);
    expect((await getWebhooks({ disabled: true })).map((w) => w.id)).toEqual([
      "wh_2",
    ]);
  });

  it("ilike with escapeLike matches wildcards literally", async () => {
    await db
      .insert(organization)
      .values({ id: "org_pct", name: "50%_off", slug: "pct" });
    const literal = await db.query.organization.findMany({
      where: { name: { ilike: `%${escapeLike("%_")}%` } },
      columns: { id: true },
    });
    const wildcard = await db.query.organization.findMany({
      where: { name: { ilike: "%_%" } },
      columns: { id: true },
    });
    expect(literal).toEqual([{ id: "org_pct" }]);
    expect(wildcard.length).toBeGreaterThan(1);
    await db.delete(organization).where(eq(organization.id, "org_pct"));
  });
});

describe("transactions (port of delete-document)", () => {
  const deleteDocument = async (documentId: string) => {
    let pagesDeleted = 0;
    await db.transaction(async (tx) => {
      // ≈ Prisma interactive tx timeout
      await tx.execute(sql`set local statement_timeout = 15000`);
      const fresh = await tx.query.document.findFirst({
        where: { id: documentId },
        columns: { totalPages: true, completedAt: true },
      });
      if (!fresh) return;
      pagesDeleted = fresh.completedAt ? fresh.totalPages : 0;
      await tx.delete(document).where(eq(document.id, documentId));
      await tx
        .update(namespace)
        .set({
          totalDocuments: decrement(namespace.totalDocuments),
          ...(pagesDeleted > 0 && {
            totalPages: decrement(namespace.totalPages, pagesDeleted),
          }),
        })
        .where(eq(namespace.id, namespaceId));
      await tx
        .update(organization)
        .set({
          totalDocuments: decrement(organization.totalDocuments),
          ...(pagesDeleted > 0 && {
            deletedPages: increment(organization.deletedPages, pagesDeleted),
          }),
        })
        .where(eq(organization.id, "org1"));
    });
    return pagesDeleted;
  };

  it("nested counter updates in one transaction", async () => {
    await db
      .update(namespace)
      .set({ totalDocuments: 25, totalPages: 50 })
      .where(eq(namespace.id, namespaceId));
    await db
      .update(organization)
      .set({ totalDocuments: 25, deletedPages: 0 })
      .where(eq(organization.id, "org1"));

    expect(await deleteDocument(docId(0))).toBe(2); // completed
    expect(await deleteDocument(docId(1))).toBe(0); // not completed
    expect(await deleteDocument(docId(1))).toBe(0); // already gone

    const ns = await db.query.namespace.findFirst({
      where: { id: namespaceId },
      columns: { totalDocuments: true, totalPages: true },
    });
    const org = await db.query.organization.findFirst({
      where: { id: "org1" },
      columns: { totalDocuments: true, deletedPages: true },
    });
    expect(ns).toEqual({ totalDocuments: 23, totalPages: 48 });
    expect(org).toEqual({ totalDocuments: 23, deletedPages: 2 });
  });

  it("rolls back on throw and on tx.rollback()", async () => {
    await expect(
      db.transaction(async (tx) => {
        await tx.delete(document).where(eq(document.id, "doc02"));
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    expect(await db.$count(document, eq(document.id, "doc02"))).toBe(1);

    const rollback = await db
      .transaction(async (tx) => {
        await tx.delete(document).where(eq(document.id, "doc02"));
        tx.rollback();
      })
      .catch((error: unknown) => error);
    expect((rollback as Error).constructor.name).toBe(
      "TransactionRollbackError",
    );
    expect(await db.$count(document, eq(document.id, "doc02"))).toBe(1);
  });

  it("array $transaction port returns a tuple", async () => {
    const [, , updated] = await db.transaction(
      async (tx) =>
        [
          await tx
            .update(namespace)
            .set({ totalDocuments: increment(namespace.totalDocuments) })
            .where(eq(namespace.id, namespaceId))
            .returning({ id: namespace.id }),
          await tx
            .update(organization)
            .set({ totalDocuments: increment(organization.totalDocuments) })
            .where(eq(organization.id, "org1")),
          (
            await tx
              .update(ingestJob)
              .set({ status: "COMPLETED" })
              .where(eq(ingestJob.id, jobId))
              .returning()
          )[0],
        ] as const,
    );
    expect(updated?.status).toBe("COMPLETED");
  });

  it("R8: a missing row is [] (no P2025); updateOrThrow / firstOrThrow throw NotFoundError", async () => {
    const missing = await db
      .update(namespace)
      .set({ name: "x" })
      .where(eq(namespace.id, "nope"))
      .returning({ id: namespace.id });
    expect(missing).toEqual([]);

    await expect(
      updateOrThrow(
        db
          .update(namespace)
          .set({ name: "x" })
          .where(eq(namespace.id, "nope"))
          .returning({ id: namespace.id }),
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      updateOrThrow(
        db
          .delete(namespace)
          .where(eq(namespace.id, "nope"))
          .returning({ id: namespace.id }),
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    const renamed = await updateOrThrow(
      db
        .update(namespace)
        .set({ name: "renamed" })
        .where(eq(namespace.id, namespaceId))
        .returning({ id: namespace.id, name: namespace.name }),
    );
    expect(renamed).toEqual({ id: namespaceId, name: "renamed" });

    expect(() => firstOrThrow(undefined, "namespace not found")).toThrow(
      NotFoundError,
    );

    const many = await db
      .update(organization)
      .set({ deletedPages: decrement(organization.deletedPages, 100) })
      .where(
        and(
          eq(organization.id, "org1"),
          sql`${organization.deletedPages} >= ${100}`,
        ),
      );
    expect(many.rowCount).toBe(0);
  });
});

describe("Postgres errors (P2002 / FK replacements)", () => {
  it("23505 wrapped in DrizzleQueryError, matched by constraint, params hidden", async () => {
    const error = await db
      .insert(namespace)
      .values({ name: "duplicate-name", slug: "n", organizationId: "org1" })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DrizzleQueryError);
    expect(pgCause(error)).toMatchObject({
      code: "23505",
      constraint: "namespace_organizationId_slug_key",
      table: "namespace",
    });
    expect(isUniqueViolation(error)).toBe(true);
    expect(isUniqueViolation(error, "namespace_organizationId_slug_key")).toBe(
      true,
    );
    expect(isUniqueViolation(error, "Hosting_slug_key")).toBe(false);
    // paramsInErrors: false (default) keeps bind values out of messages
    expect((error as Error).message).not.toContain("duplicate-name");
  });

  it("23505 inside a transaction", async () => {
    const error = await db
      .transaction(async (tx) => {
        await tx
          .insert(organization)
          .values({ id: "org3", name: "x", slug: "o" });
      })
      .catch((e: unknown) => e);
    expect(isUniqueViolation(error, "organization_slug_key")).toBe(true);
  });

  it("23503 foreign key", async () => {
    const error = await db
      .insert(namespace)
      .values({ name: "x", slug: "zz", organizationId: "missing" })
      .catch((e: unknown) => e);
    expect(isForeignKeyViolation(error)).toBe(true);
    expect(isForeignKeyViolation(error, "namespace_organizationId_fkey")).toBe(
      true,
    );
    expect(isUniqueViolation(error)).toBe(false);
  });
});

describe(`timestamp(3) in ${Intl.DateTimeFormat().resolvedOptions().timeZone} (R7)`, () => {
  const known = new Date(Date.UTC(2026, 5, 1, 10, 0, 0, 123));
  // offset of the process time zone at that instant, in ms (Cairo: -3 h)
  const localOffsetMs = known.getTimezoneOffset() * 60_000;

  beforeAll(async () => {
    await db
      .update(document)
      .set({ processingAt: known })
      .where(eq(document.id, "doc05"));
  });

  it("ORM reads and writes are TZ-safe; the stored wall clock is UTC", async () => {
    const row = await db.query.document.findFirst({
      where: { id: "doc05" },
      columns: { processingAt: true },
    });
    expect(row?.processingAt?.toISOString()).toBe(known.toISOString());

    const { rows } = await getTestPool().query<{ t: string }>(
      `select "processingAt"::text as t from document where id = 'doc05'`,
    );
    expect(rows[0]?.t).toBe("2026-06-01 10:00:00.123");
  });

  it("db.execute parses timestamps in the process TZ (H4)", async () => {
    const result = await db.execute<{ processingAt: Date }>(
      sql`select ${document.processingAt} from ${document} where ${document.id} = 'doc05'`,
    );
    const value = result.rows[0]?.processingAt;
    expect(value).toBeInstanceOf(Date);
    expect(value!.getTime()).toBe(known.getTime() + localOffsetMs);
  });

  it("a raw Date param in sql`` matches only in UTC; ISO + at time zone 'UTC' always", async () => {
    const raw = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${document} where ${document.processingAt} = ${known}`,
    );
    expect(raw.rows[0]?.n === 1).toBe(localOffsetMs === 0);

    const iso = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from ${document} where ${document.processingAt} = ${known.toISOString()}::timestamptz at time zone 'UTC'`,
    );
    expect(iso.rows[0]?.n).toBe(1);
  });

  it("column-typed comparisons encode through the codec", async () => {
    const core = await db
      .select({ id: document.id })
      .from(document)
      .where(eq(document.processingAt, known));
    expect(core).toEqual([{ id: "doc05" }]);

    const rqbEq = await db.query.document.findMany({
      where: { processingAt: { eq: known } },
      columns: { id: true },
    });
    const rqbLt = await db.query.document.findMany({
      where: { processingAt: { lt: new Date(known.getTime() + 1) } },
      columns: { id: true },
    });
    expect(rqbEq).toEqual([{ id: "doc05" }]);
    expect(rqbLt).toEqual([{ id: "doc05" }]);

    const [mapped] = await db
      .select({
        at: sql<Date>`${document.processingAt}`.mapWith(document.processingAt),
      })
      .from(document)
      .where(eq(document.id, "doc05"));
    expect(mapped?.at.toISOString()).toBe(known.toISOString());
  });

  it("R2: a Date shorthand is silently dropped (returns every row)", async () => {
    const rows = await db.query.document.findMany({
      // @ts-expect-error -- the literal is a type error; built objects are not
      where: { processingAt: known },
      columns: { id: true },
    });
    expect(rows.length).toBeGreaterThan(1);
  });
});
