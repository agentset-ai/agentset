/**
 * `@agentset/db/drizzle-trigger`: a task keeps `const db = getDrizzle()`
 * across a Trigger.dev wait, while the run's pool is ended on wait and
 * rebuilt on resume. The proxy must follow the current pool.
 */
import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";

import { getHarnessConfig } from "@agentset/test-utils/config";
import { databaseUrl, workerDatabaseName } from "@agentset/test-utils/pg";

import { organization } from "../../src/drizzle/client";
import { createTriggerDb } from "../../src/drizzle/trigger";

const url = databaseUrl(getHarnessConfig(), workerDatabaseName());
const pools: pg.Pool[] = [];
const newPool = () => {
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  pools.push(pool);
  return pool;
};

afterAll(async () => {
  await Promise.all(pools.map((pool) => pool.end().catch(() => undefined)));
});

describe("createTriggerDb", () => {
  it("builds lazily and follows the pool across end (wait) and rebuild (resume)", async () => {
    let current: pg.Pool | undefined;
    let calls = 0;
    const db = createTriggerDb(() => {
      calls++;
      current ??= newPool();
      return current;
    });
    expect(calls).toBe(0);

    await db
      .insert(organization)
      .values({ id: "org_trigger", name: "t", slug: "trigger" });
    const before = await db.query.organization.findFirst({
      where: { id: "org_trigger" },
      columns: { id: true },
    });
    expect(before).toEqual({ id: "org_trigger" });

    // wait: the run ends its pool
    await current!.end();
    await expect(db.execute(sql`select 1`)).rejects.toThrow();

    // resume: a new pool, same cached `db`
    current = newPool();
    const after = await db.transaction(async (tx) => {
      await tx
        .update(organization)
        .set({ name: "resumed" })
        .where(eq(organization.id, "org_trigger"));
      return tx.query.organization.findFirst({
        where: { id: "org_trigger" },
        columns: { name: true },
      });
    });
    expect(after).toEqual({ name: "resumed" });
    expect(await db.$count(organization)).toBe(1);
    expect(db.$client).toBe(current);
  });
});
