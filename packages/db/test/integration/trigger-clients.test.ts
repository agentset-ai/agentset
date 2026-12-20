/**
 * `@agentset/db/trigger`: one pg.Pool per Trigger.dev run for Prisma and
 * Drizzle. Tasks keep `const db = getDb()` across waits while the run ends
 * the pool on wait and builds a new one on resume; both clients must
 * follow the current pool.
 */
import type pg from "pg";
import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import { truncateAll } from "@agentset/test-utils/pg";

import type { TriggerClients } from "../../src/trigger";
import { organization } from "../../src/drizzle/client";
import { createTriggerClients } from "../../src/trigger";

const opened: TriggerClients[] = [];
const open = () => {
  const clients = createTriggerClients();
  opened.push(clients);
  return clients;
};

afterEach(async () => {
  await Promise.all(opened.splice(0).map((clients) => clients.close()));
  await truncateAll();
});

const currentPool = (clients: TriggerClients) => clients.drizzle.$client;

describe("createTriggerClients", () => {
  it("runs Prisma and Drizzle on one pool", async () => {
    const { prisma, drizzle, connect } = open();
    await connect();

    await drizzle
      .insert(organization)
      .values({ id: "org_run", name: "run", slug: "run" });
    const pool = drizzle.$client;
    expect(pool.totalCount).toBe(1);

    // Prisma reads through the same pool: no second pool, no second client
    expect(
      await prisma.organization.findUnique({
        where: { id: "org_run" },
        select: { slug: true },
      }),
    ).toEqual({ slug: "run" });
    expect(drizzle.$client).toBe(pool);
    expect(pool.totalCount).toBe(1);
  });

  it("keeps cached clients working across a wait (end) and resume (new pool)", async () => {
    const clients = open();
    await clients.connect();
    // what a task does: cache both, query, wait, query again
    const { prisma, drizzle } = clients;

    await prisma.organization.create({
      data: { id: "org_wait", name: "before", slug: "wait" },
    });
    const before = currentPool(clients);
    expect(before.totalCount).toBe(1);

    await clients.suspend();
    expect(before.ended).toBe(true);

    await clients.resume();
    await drizzle
      .update(organization)
      .set({ name: "after" })
      .where(eq(organization.id, "org_wait"));
    expect(
      await prisma.organization.findUnique({
        where: { id: "org_wait" },
        select: { name: true },
      }),
    ).toEqual({ name: "after" });

    const after = currentPool(clients);
    expect(after).not.toBe(before);
    expect(after.ended).toBe(false);
    expect(after.totalCount).toBe(1);

    // transactions run on the new pool too
    await prisma.$transaction(async (tx) => {
      await tx.organization.update({
        where: { id: "org_wait" },
        data: { name: "prisma tx" },
      });
    });
    const name = await drizzle.transaction(async (tx) => {
      const [row] = await tx
        .update(organization)
        .set({ name: sql`${organization.name} || ' + drizzle tx'` })
        .where(eq(organization.id, "org_wait"))
        .returning({ name: organization.name });
      return row?.name;
    });
    expect(name).toBe("prisma tx + drizzle tx");
  });

  it("survives several waits and ends the last pool on close", async () => {
    const clients = open();
    await clients.connect();
    const pools: pg.Pool[] = [];

    for (let wait = 0; wait < 3; wait++) {
      expect(await clients.prisma.organization.count()).toBe(0);
      expect(await clients.drizzle.$count(organization)).toBe(0);
      pools.push(currentPool(clients));
      await clients.suspend();
      await clients.resume();
    }

    expect(new Set(pools).size).toBe(3);
    expect(pools.every((pool) => pool.ended)).toBe(true);

    await clients.drizzle.execute(sql`select 1`);
    const last = currentPool(clients);
    await clients.close();
    expect(last.ended).toBe(true);
    // a second close (or a close after a wait) is a no-op
    await clients.close();
  });

  it("opens no connection before the first query", async () => {
    const clients = open();
    await clients.connect();
    expect(currentPool(clients).totalCount).toBe(0);
  });
});
