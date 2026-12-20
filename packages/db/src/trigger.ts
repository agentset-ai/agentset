/**
 * `@agentset/db/trigger`: the database clients of one Trigger.dev run.
 *
 * One pg.Pool per run serves both ORMs (Prisma until L4-06, Drizzle). The
 * run ends it while it waits (`suspend`) and builds a new one when it
 * resumes, but tasks keep `const db = getDb()` across waits, so neither
 * client holds a pool: Prisma's adapter gets a stand-in that forwards every
 * call to the run's current pool, and Drizzle is the `createTriggerDb`
 * proxy over the same pool. Never await a wait inside a transaction: its
 * connection belongs to the pool that the wait ends.
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

import type { Db } from "./drizzle/client";
import { PrismaClient } from "../generated/client";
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

/**
 * A pg.Pool for `PrismaPg` that is always the run's current pool. It passes
 * the adapter's `instanceof Pool` check (an object it doesn't recognize is
 * read as a pool config, and the adapter would build a pool of its own).
 */
const forwardingPool = (getPool: () => Pool) =>
  new Proxy(Object.create(Pool.prototype) as Pool, {
    get(_target, property) {
      const pool = getPool();
      const value: unknown = Reflect.get(pool, property, pool);
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(pool)
        : value;
    },
    has: (_target, property) => Reflect.has(getPool(), property),
  });

export interface TriggerClients {
  /** Prisma, for tasks not yet ported (L4-05, L4-06). */
  prisma: PrismaClient;
  /** Drizzle on the same pool. */
  drizzle: Db;
  /** Run start: connects Prisma (pg opens connections on first query). */
  connect: () => Promise<void>;
  /** The run waits: disconnects Prisma and ends the pool. */
  suspend: () => Promise<void>;
  /** The run resumed: the next query builds a new pool. */
  resume: () => Promise<void>;
  /** Run end (also after a failure): like `suspend`. */
  close: () => Promise<void>;
}

export const createTriggerClients = (): TriggerClients => {
  let current: Pool | undefined;
  const getPool = () => (current ??= createPool());

  const prisma = new PrismaClient({
    adapter: new PrismaPg(forwardingPool(getPool)),
    ...(process.env.NODE_ENV !== "development" && {
      transactionOptions: { maxWait: 7000, timeout: 15000 },
    }),
  });

  const end = async () => {
    // Prisma first: its adapter detaches its listener from the current pool
    try {
      await prisma.$disconnect();
    } finally {
      const pool = current;
      current = undefined;
      await pool?.end();
    }
  };

  return {
    prisma,
    drizzle: createTriggerDb(getPool),
    connect: () => prisma.$connect(),
    suspend: end,
    resume: () => prisma.$connect(),
    close: end,
  };
};
