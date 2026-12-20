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

import type { Db } from "./drizzle/client";
import { createTriggerDb } from "./drizzle/trigger";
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
