/**
 * The run's database clients (src/db.ts) on the harness Postgres, driven
 * through the Trigger.dev lifecycle the SDK calls: middleware around the
 * run, onWait/onResume around each wait. A task caches `getDb()` and
 * `getDrizzle()`, waits (the pool ends), and queries again with the same
 * references (a new pool).
 */
import type pg from "pg";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { organization } from "@agentset/db/drizzle";
import { getTestPool, truncateAll } from "@agentset/test-utils/pg";

type Hook = () => Promise<void>;
type Middleware = (args: {
  ctx: { run: { region: string }; environment: { type: string } };
  next: () => Promise<void>;
}) => Promise<void>;

const lifecycle = vi.hoisted(() => ({
  middleware: undefined as Middleware | undefined,
  onWait: undefined as Hook | undefined,
  onResume: undefined as Hook | undefined,
}));

// the SDK's run-scoped locals and global lifecycle hooks, one run at a time
vi.mock("@trigger.dev/sdk", () => {
  const values = new Map<object, unknown>();
  return {
    locals: {
      create: () => ({}),
      set: (key: object, value: unknown) => {
        values.set(key, value);
        return value;
      },
      getOrThrow: (key: object) => {
        if (!values.has(key)) throw new Error("local not set");
        return values.get(key);
      },
    },
    tasks: {
      middleware: (_name: string, fn: Middleware) => {
        lifecycle.middleware = fn;
      },
      onWait: (_name: string, fn: Hook) => {
        lifecycle.onWait = fn;
      },
      onResume: (_name: string, fn: Hook) => {
        lifecycle.onResume = fn;
      },
    },
  };
});

const { getDb, getDrizzle } = await import("../../src/db");

const ctx = {
  run: { region: "us-east-1" },
  environment: { type: "PRODUCTION" },
};

/** Runs `task` the way Trigger.dev does: inside the middleware. */
const run = (task: () => Promise<void>) =>
  lifecycle.middleware!({ ctx, next: task });

/** A wait inside the task: the SDK calls onWait, then onResume. */
const wait = async () => {
  await lifecycle.onWait!();
  await lifecycle.onResume!();
};

beforeAll(() => {
  expect(lifecycle.middleware).toBeTypeOf("function");
  expect(lifecycle.onWait).toBeTypeOf("function");
  expect(lifecycle.onResume).toBeTypeOf("function");
});

afterEach(async () => {
  await truncateAll();
});

describe("jobs db lifecycle", () => {
  it("keeps the task's cached clients working across waits", async () => {
    const pools: pg.Pool[] = [];

    await run(async () => {
      const db = getDb();
      const drizzle = getDrizzle();

      await drizzle
        .insert(organization)
        .values({ id: "org_task", name: "queued", slug: "task" });
      pools.push(drizzle.$client);

      await wait();
      expect(pools[0]!.ended).toBe(true);

      // same references after the wait
      await db.organization.update({
        where: { id: "org_task" },
        data: { name: "processing" },
      });
      pools.push(drizzle.$client);

      await wait();

      const [row] = await drizzle
        .update(organization)
        .set({ name: "done" })
        .where(eq(organization.id, "org_task"))
        .returning({ name: organization.name });
      expect(row).toEqual({ name: "done" });
      expect(
        await db.organization.findUnique({
          where: { id: "org_task" },
          select: { name: true },
        }),
      ).toEqual({ name: "done" });
      pools.push(drizzle.$client);
      // one pool per wait segment, for both ORMs
      expect(drizzle.$client.totalCount).toBe(1);
    });

    expect(new Set(pools).size).toBe(3);
    // the run's last pool ends with the run
    expect(pools.every((pool) => pool.ended)).toBe(true);

    const { rows } = await getTestPool().query<{ name: string }>(
      `SELECT name FROM organization WHERE id = 'org_task'`,
    );
    expect(rows).toEqual([{ name: "done" }]);
  });

  it("ends the pool when the run fails", async () => {
    let pool: pg.Pool | undefined;

    await expect(
      run(async () => {
        await getDrizzle().$count(organization);
        pool = getDrizzle().$client;
        throw new Error("task failed");
      }),
    ).rejects.toThrow("task failed");

    expect(pool?.ended).toBe(true);
  });

  it("gives each run its own pool", async () => {
    const pools: pg.Pool[] = [];
    for (let i = 0; i < 2; i++) {
      await run(async () => {
        await getDb().organization.count();
        pools.push(getDrizzle().$client);
      });
    }
    expect(pools[0]).not.toBe(pools[1]);
    expect(pools.every((pool) => pool.ended)).toBe(true);
  });
});
