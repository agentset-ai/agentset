/**
 * `@agentset/db/client`: the web process's database clients. One pg.Pool
 * serves both ORMs until L4-10: Prisma through `@prisma/adapter-pg`, Drizzle
 * through `createDb(pool)`. A second pool would double the process's share
 * of the pooler's connections (docs/ops/drizzle.md, connection budget).
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";

import { isEuRegion } from "@agentset/utils";

import { PrismaClient } from "../generated/client";
import { createDb } from "./drizzle/client";
import { getDatabaseSslConfig } from "./ssl";

const createClients = () => {
  const connectionString = process.env.DATABASE_URL!;
  const pool = new Pool({
    connectionString,
    ssl: getDatabaseSslConfig(connectionString),
  });
  // pg emits idle-client errors (server closed the connection) on the pool,
  // and an unhandled 'error' event crashes the process; the pool drops the
  // client and the next query opens a new one. Prisma's adapter adds the
  // same kind of listener, but only once Prisma connects.
  pool.on("error", () => undefined);
  attachDatabasePool(pool);

  return {
    pool,
    prisma: new PrismaClient({
      adapter: new PrismaPg(pool),
      // Prisma's own error log prints driver messages as they are; on EU only
      // the callers' logError summaries may reach the logs.
      log:
        process.env.NODE_ENV === "development"
          ? ["query", "error", "warn"]
          : isEuRegion
            ? []
            : ["error"],
    }),
    drizzle: createDb(pool),
  };
};

const globalForDb = globalThis as unknown as {
  agentsetDb: ReturnType<typeof createClients> | undefined;
};

const clients = globalForDb.agentsetDb ?? createClients();

if (process.env.NODE_ENV !== "production") globalForDb.agentsetDb = clients;

/** The one pg.Pool behind both clients. */
export const pool = clients.pool;

/** Prisma, for code not yet ported (L4-07..L4-09). */
export const db = clients.prisma;

/** Drizzle (`@agentset/db/drizzle`) on the same pool. */
export const drizzleDb = clients.drizzle;
