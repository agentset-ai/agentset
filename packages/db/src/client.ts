/**
 * `@agentset/db/client`: the web process's database client, Drizzle
 * (`createDb`) on one pg.Pool. Trigger.dev runs use `@agentset/db/trigger`
 * instead (docs/ops/drizzle.md, connection budget).
 */
import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";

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
  // client and the next query opens a new one
  pool.on("error", () => undefined);
  attachDatabasePool(pool);

  return { pool, drizzle: createDb(pool) };
};

const globalForDb = globalThis as unknown as {
  agentsetDb: ReturnType<typeof createClients> | undefined;
};

const clients = globalForDb.agentsetDb ?? createClients();

if (process.env.NODE_ENV !== "production") globalForDb.agentsetDb = clients;

/** The process's pg.Pool. */
export const pool = clients.pool;

/** Drizzle (`@agentset/db/drizzle`) on that pool. */
export const drizzleDb = clients.drizzle;
