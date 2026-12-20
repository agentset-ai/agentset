/**
 * `@agentset/db/client`: the web process has one pg.Pool, with Drizzle on
 * it and nothing else. A second pool would double the process's share of
 * the pooler's connection budget (docs/ops/drizzle.md).
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { truncateAll } from "@agentset/test-utils/pg";

import { organization } from "../../src/drizzle/client";

const attachDatabasePool = vi.hoisted(() => vi.fn());
vi.mock("@vercel/functions", () => ({ attachDatabasePool }));

const client = await import("../../src/client");
const { drizzleDb, pool } = client;
// mock calls are cleared before each test
const attachCalls = attachDatabasePool.mock.calls.slice();

afterAll(async () => {
  await pool.end();
  await truncateAll();
});

describe("web client", () => {
  it("builds one pool, attached for Vercel Fluid, and no connection yet", () => {
    expect(attachCalls).toEqual([[pool]]);
    expect(drizzleDb.$client).toBe(pool);
    expect(pool.totalCount).toBe(0);
    // Prisma is gone from the web process
    expect(Object.keys(client).sort()).toEqual(["drizzleDb", "pool"]);
  });

  it("runs Drizzle on that pool", async () => {
    await drizzleDb
      .insert(organization)
      .values({ id: "org_web", name: "web", slug: "web" });
    expect(pool.totalCount).toBe(1);

    const [row] = await drizzleDb
      .update(organization)
      .set({ name: sql`${organization.name} || ' + drizzle'` })
      .where(eq(organization.id, "org_web"))
      .returning({ name: organization.name });
    expect(row).toEqual({ name: "web + drizzle" });
    expect(pool.totalCount).toBe(1);

    // concurrent transactions grow the one pool
    const read = () =>
      drizzleDb.transaction(async (tx) => {
        await tx.execute(sql`select pg_sleep(0.05)`);
        return tx.query.organization.findFirst({
          where: { id: "org_web" },
          columns: { name: true },
        });
      });
    expect(await Promise.all([read(), read()])).toEqual([
      { name: "web + drizzle" },
      { name: "web + drizzle" },
    ]);
    expect(pool.totalCount).toBe(2);
  });

  it("is a process singleton outside production (dev reloads)", async () => {
    vi.resetModules();
    const again = await import("../../src/client");
    expect(again.pool).toBe(pool);
    expect(again.drizzleDb).toBe(drizzleDb);
  });
});
