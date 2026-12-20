/**
 * `@agentset/db/drizzle-trigger`: Drizzle for Trigger.dev runs.
 *
 * A pg.Pool cannot be reused after `end()`, so the run's pool owner
 * (src/trigger.ts, `createTriggerRunDb`) ends it on wait and builds a new
 * one after the resume. Tasks keep `const db = getDrizzle()` across waits,
 * so this returns a stable proxy that builds the Drizzle instance lazily
 * for whatever pool `getPool()` returns at call time. Never await a wait
 * inside a transaction: the transaction keeps its connection from the old
 * pool.
 */
import type { Pool } from "pg";

import type { Db } from "./client";
import { createDb } from "./client";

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

export type { Db, DbOrTx, Tx } from "./client";
