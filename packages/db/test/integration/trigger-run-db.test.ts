/**
 * `@agentset/db/trigger`: one pg.Pool per Trigger.dev run, for Drizzle.
 * Tasks keep `const db = getDrizzle()` across waits while the run ends the
 * pool on wait and the first query after the resume builds a new one; `db`
 * must follow the current pool.
 */
import type pg from "pg";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import { truncateAll } from "@agentset/test-utils/pg";

import type { TriggerRunDb } from "../../src/trigger";
import { organization } from "../../src/drizzle/client";
import { createTriggerRunDb } from "../../src/trigger";

const opened: TriggerRunDb[] = [];
const open = () => {
  const run = createTriggerRunDb();
  opened.push(run);
  return run;
};

afterEach(async () => {
  await Promise.all(opened.splice(0).map((run) => run.close()));
  await truncateAll();
});

describe("createTriggerRunDb", () => {
  it("keeps the cached db working across a wait (end) and resume (new pool)", async () => {
    const run = open();
    // what a task does: cache it, query, wait, query again
    const { db } = run;

    await db
      .insert(organization)
      .values({ id: "org_wait", name: "before", slug: "wait" });
    const before = db.$client;
    expect(before.totalCount).toBe(1);

    await run.suspend();
    expect(before.ended).toBe(true);

    await db
      .update(organization)
      .set({ name: "after" })
      .where(eq(organization.id, "org_wait"));
    const after = db.$client;
    expect(after).not.toBe(before);
    expect(after.ended).toBe(false);
    expect(after.totalCount).toBe(1);

    // transactions run on the new pool too
    const name = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(organization)
        .set({ name: sql`${organization.name} || ' + tx'` })
        .where(eq(organization.id, "org_wait"))
        .returning({ name: organization.name });
      return row?.name;
    });
    expect(name).toBe("after + tx");
    expect(db.$client).toBe(after);
  });

  it("survives several waits and ends the last pool on close", async () => {
    const run = open();
    const pools: pg.Pool[] = [];

    for (let wait = 0; wait < 3; wait++) {
      expect(await run.db.$count(organization)).toBe(0);
      pools.push(run.db.$client);
      await run.suspend();
    }

    expect(new Set(pools).size).toBe(3);
    expect(pools.every((pool) => pool.ended)).toBe(true);

    await run.db.execute(sql`select 1`);
    const last = run.db.$client;
    await run.close();
    expect(last.ended).toBe(true);
    // a second close (or a close after a wait) is a no-op
    await run.close();
  });

  it("opens no connection before the first query", async () => {
    const run = open();
    const pool = run.db.$client;
    expect(pool.totalCount).toBe(0);
    await run.db.$count(organization);
    expect(pool.totalCount).toBe(1);
  });

  it("gives each run its own pool", async () => {
    const [first, second] = [open(), open()];
    await Promise.all([
      first.db.$count(organization),
      second.db.$count(organization),
    ]);
    expect(first.db.$client).not.toBe(second.db.$client);
    // one run ending leaves the other's pool open
    await first.close();
    expect(await second.db.$count(organization)).toBe(0);
  });
});
