/**
 * RQBv2 filter edge cases the Prisma → Drizzle port relies on (port of the
 * pre-port probes): empty IN/AND, relation none/some/false, OR across a
 * relation, ilike, omitted columns, offset/limit, two-level relation filters,
 * orderBy callbacks, SQL at the root (R9) and EmptyFilter.
 */
import { EmptyFilter, eq, inArray, sql } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { getTestPool, truncateAll } from "@agentset/test-utils/pg";

import type { Db } from "../../src/drizzle/client";
import {
  createDb,
  document,
  ingestJob,
  member,
  namespace,
  organization,
  user,
} from "../../src/drizzle/client";

let db: Db;

beforeAll(async () => {
  const pool = getTestPool();
  await truncateAll(pool);
  db = createDb(pool);

  await db.insert(organization).values([
    { id: "org1", name: "Org one", slug: "o", logo: "l", metadata: "m" },
    { id: "org2", name: "other", slug: "o2" },
  ]);
  await db.insert(user).values({ id: "u1", name: "U", email: "u@x" });
  await db.insert(member).values({
    id: "m1",
    organizationId: "org1",
    userId: "u1",
    createdAt: new Date(),
  });
  await db
    .insert(namespace)
    .values({ id: "ns1", name: "n", slug: "n", organizationId: "org1" });
  await db.insert(ingestJob).values({
    id: "job1",
    namespaceId: "ns1",
    payload: { type: "TEXT", text: "x" },
  });
  await db.insert(document).values(
    ["d1", "d2", "d3", "d4", "d5"].map((id, i) => ({
      id,
      namespaceId: "ns1",
      ingestJobId: "job1",
      source: { type: "TEXT" as const, text: id },
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
    })),
  );
});

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

describe("RQBv2 filters", () => {
  it("`{ in: [] }` matches nothing (1 = 0), no throw", async () => {
    const rows = await db.query.document.findMany({
      where: { status: { in: [] } },
      columns: { id: true },
    });
    expect(rows).toEqual([]);
  });

  it("R4: `AND: []` throws", async () => {
    await expect(
      db.query.document.findMany({ where: { AND: [] }, columns: { id: true } }),
    ).rejects.toThrow(/empty array/i);
  });

  it("relation some / none / false", async () => {
    const some = await db.query.organization.findMany({
      where: { members: { userId: "u1" } },
      columns: { id: true },
    });
    const none = await db.query.organization.findMany({
      where: { NOT: { members: { userId: "u1" } } },
      columns: { id: true },
    });
    const withoutNamespaces = await db.query.organization.findMany({
      where: { namespaces: false },
      columns: { id: true },
    });
    expect(ids(some)).toEqual(["org1"]);
    expect(ids(none)).toEqual(["org2"]);
    expect(ids(withoutNamespaces)).toEqual(["org2"]);
  });

  it("OR mixing a column and a relation filter", async () => {
    const rows = await db.query.organization.findMany({
      where: { OR: [{ id: "org2" }, { members: { userId: "u1" } }] },
      columns: { id: true },
      orderBy: { id: "asc" },
    });
    expect(ids(rows)).toEqual(["org1", "org2"]);
  });

  it("ilike is case-insensitive", async () => {
    const rows = await db.query.organization.findMany({
      where: { name: { ilike: "o%" } },
      columns: { id: true },
      orderBy: { id: "asc" },
    });
    expect(ids(rows)).toEqual(["org1", "org2"]);
  });

  it("`columns: { x: false }` = Prisma omit", async () => {
    const org = await db.query.organization.findFirst({
      where: { id: "org1" },
      columns: { metadata: false, logo: false },
    });
    expect(org).toBeDefined();
    expect(org).not.toHaveProperty("metadata");
    expect(org).not.toHaveProperty("logo");
    expect(org).toHaveProperty("slug", "o");
  });

  it("offset/limit = skip/take", async () => {
    const rows = await db.query.document.findMany({
      orderBy: { id: "asc" },
      limit: 2,
      offset: 3,
      columns: { id: true },
    });
    expect(ids(rows)).toEqual(["d4", "d5"]);
  });

  it("two-level relation filter", async () => {
    const match = await db.query.document.findMany({
      where: { namespace: { organization: { slug: "o" } } },
      columns: { id: true },
    });
    const noMatch = await db.query.document.findMany({
      where: { namespace: { organization: { slug: "o2" } } },
      columns: { id: true },
    });
    expect(match).toHaveLength(5);
    expect(noMatch).toEqual([]);
  });

  it("orderBy callback uses the callback's table", async () => {
    const rows = await db.query.document.findMany({
      orderBy: (t, { desc }) => [desc(t.createdAt), desc(t.id)],
      limit: 1,
      columns: { id: true },
    });
    expect(ids(rows)).toEqual(["d5"]);
  });

  it("R9: SQL at the root of `where` throws; RAW with the callback's table works", async () => {
    await expect(
      db.query.document.findMany({
        where: eq(document.id, "d1") as never,
        columns: { id: true },
      }),
    ).rejects.toThrow(/Unknown relational filter field/);

    const raw = await db.query.document.findMany({
      where: { RAW: (t) => sql`${t.id} = ${"d1"}` },
      columns: { id: true },
    });
    expect(ids(raw)).toEqual(["d1"]);
  });

  it("core inArray(col, []) matches nothing", async () => {
    const rows = await db
      .select({ id: document.id })
      .from(document)
      .where(inArray(document.id, []));
    expect(rows).toEqual([]);
  });

  it("`where: EmptyFilter` skips the whole filter", async () => {
    const rows = await db.query.document.findMany({
      where: EmptyFilter,
      columns: { id: true },
    });
    expect(rows).toHaveLength(5);
  });
});
