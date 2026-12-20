/**
 * `@agentset/db/trigger`: the database of one Trigger.dev run (Drizzle).
 *
 * One pg.Pool per run. The run ends it while it waits (`suspend`) and the
 * first query after the resume builds a new one, but tasks keep
 * `const db = getDrizzle()` across waits, so `db` holds no pool: it is the
 * `createTriggerDb` proxy over the run's current pool. Never await a wait
 * inside a transaction: its connection belongs to the pool that the wait
 * ends.
 */
import { Pool } from "pg";

import type { Db } from "./index";
import { createDb } from "./index";
import { getDatabaseSslConfig } from "./ssl";

const createPool = () => {
  const connectionString = process.env.DATABASE_URL!;
  const pool = new Pool({
    connectionString,
    ssl: getDatabaseSslConfig(connectionString),
  });
  // idle-client errors: the pool drops the client, the next query reconnects
  pool.on("error", () => undefined);
  return pool;
};

/**
 * A stable Drizzle proxy over whatever pool `getPool()` returns at call
 * time: a pg.Pool can't be reused after `end()`, so the run's pool changes
 * across waits while tasks keep the same `db`. Builds one Drizzle instance
 * per pool, lazily.
 */
export const createTriggerDb = (getPool: () => Pool): Db => {
  const instances = new WeakMap<Pool, Db>();
  const current = () => {
    const pool = getPool();
    let db = instances.get(pool);
    if (!db) {
      db = createDb(pool);
      instances.set(pool, db);
    }
    return db;
  };

  return new Proxy({} as Db, {
    get(_target, property) {
      const db = current();
      const value: unknown = Reflect.get(db, property, db);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(db)
        : value;
    },
    has: (_target, property) => Reflect.has(current(), property),
  });
};

export interface TriggerRunDb {
  /** Drizzle on the run's current pool; opens it on the first query. */
  db: Db;
  /** The run waits: ends the pool; the next query builds a new one. */
  suspend: () => Promise<void>;
  /** Run end (also after a failure): like `suspend`. */
  close: () => Promise<void>;
}

export const createTriggerRunDb = (): TriggerRunDb => {
  let current: Pool | undefined;

  const end = async () => {
    const pool = current;
    current = undefined;
    await pool?.end();
  };

  return {
    db: createTriggerDb(() => (current ??= createPool())),
    suspend: end,
    close: end,
  };
};
