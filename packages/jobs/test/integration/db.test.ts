/**
 * The run's database (src/db.ts) on the harness Postgres, driven through
 * the Trigger.dev lifecycle the SDK calls: middleware around the run,
 * onWait/onResume around each wait. A task caches `getDrizzle()`, waits
 * (the pool ends), and queries again with the same reference (a new pool).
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

const { getDrizzle } = await import("../../src/db");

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
  await lifecycle.onResume?.();
};

beforeAll(() => {
  expect(lifecycle.middleware).toBeTypeOf("function");
  expect(lifecycle.onWait).toBeTypeOf("function");
  // the first query after a resume opens the new pool: no hook needed
  expect(lifecycle.onResume).toBeUndefined();
});

afterEach(async () => {
  await truncateAll();
});

describe("jobs db lifecycle", () => {
  it("keeps the task's cached db working across waits", async () => {
    const pools: pg.Pool[] = [];

    await run(async () => {
      const db = getDrizzle();

      await db
        .insert(organization)
        .values({ id: "org_task", name: "queued", slug: "task" });
      pools.push(db.$client);

      await wait();
      expect(pools[0]!.ended).toBe(true);

      // same reference after the wait
      await db
        .update(organization)
        .set({ name: "processing" })
        .where(eq(organization.id, "org_task"));
      pools.push(db.$client);

      await wait();

      const row = await db.transaction(async (tx) => {
        await tx
          .update(organization)
          .set({ name: "done" })
          .where(eq(organization.id, "org_task"));
        return tx.query.organization.findFirst({
          where: { id: "org_task" },
          columns: { name: true },
        });
      });
      expect(row).toEqual({ name: "done" });
      pools.push(db.$client);
      // one pool per wait segment
      expect(db.$client.totalCount).toBe(1);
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
        await getDrizzle().$count(organization);
        pools.push(getDrizzle().$client);
      });
    }
    expect(pools[0]).not.toBe(pools[1]);
    expect(pools.every((pool) => pool.ended)).toBe(true);
  });

  it("opens no connection before the run's first query", async () => {
    await run(async () => {
      const pool = getDrizzle().$client;
      expect(pool.totalCount).toBe(0);
      await getDrizzle().$count(organization);
      expect(pool.totalCount).toBe(1);
    });
  });
});
