/**
 * `@agentset/db/client`: the web process has one pg.Pool, shared by Prisma
 * (`@prisma/adapter-pg`) and Drizzle. If the adapter did not take the pool
 * (it builds its own from anything that isn't a `pg.Pool` instance), the
 * process would hold two pools against the pooler's connection budget.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it, vi } from "vitest";

import { truncateAll } from "@agentset/test-utils/pg";

import { organization } from "../../src/drizzle/client";

const attachDatabasePool = vi.hoisted(() => vi.fn());
vi.mock("@vercel/functions", () => ({ attachDatabasePool }));

const { db, drizzleDb, pool } = await import("../../src/client");
// mock calls are cleared before each test
const attachCalls = attachDatabasePool.mock.calls.slice();

afterAll(async () => {
  await db.$disconnect();
  await pool.end();
  await truncateAll();
});

describe("web clients", () => {
  it("builds one pool, attached for Vercel Fluid, and no connection yet", () => {
    expect(attachCalls).toEqual([[pool]]);
    expect(drizzleDb.$client).toBe(pool);
    expect(pool.totalCount).toBe(0);
  });

  it("runs Prisma and Drizzle on that pool", async () => {
    await db.organization.create({
      data: { id: "org_web", name: "web", slug: "web" },
    });
    expect(pool.totalCount).toBe(1);

    const [row] = await drizzleDb
      .update(organization)
      .set({ name: sql`${organization.name} || ' + drizzle'` })
      .where(eq(organization.id, "org_web"))
      .returning({ name: organization.name });
    expect(row).toEqual({ name: "web + drizzle" });
    expect(pool.totalCount).toBe(1);

    // concurrent queries from both grow the one pool
    const [prismaRow, drizzleRow] = await Promise.all([
      db.$transaction(async (tx) => {
        await tx.$executeRaw`select pg_sleep(0.05)`;
        return tx.organization.findUnique({
          where: { id: "org_web" },
          select: { name: true },
        });
      }),
      drizzleDb.transaction(async (tx) => {
        await tx.execute(sql`select pg_sleep(0.05)`);
        return tx.query.organization.findFirst({
          where: { id: "org_web" },
          columns: { name: true },
        });
      }),
    ]);
    expect(prismaRow).toEqual({ name: "web + drizzle" });
    expect(drizzleRow).toEqual({ name: "web + drizzle" });
    expect(pool.totalCount).toBe(2);
  });

  it("is a process singleton outside production (dev reloads)", async () => {
    vi.resetModules();
    const again = await import("../../src/client");
    expect(again.pool).toBe(pool);
    expect(again.db).toBe(db);
    expect(again.drizzleDb).toBe(drizzleDb);
  });
});
