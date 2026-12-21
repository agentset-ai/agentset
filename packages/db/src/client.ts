import { PrismaPg } from "@prisma/adapter-pg";
import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";

import { isEuRegion } from "@agentset/utils";

import { PrismaClient } from "../generated/client";
import { getDatabaseSslConfig } from "./ssl";

const createPrismaClient = () => {
  const connectionString = process.env.DATABASE_URL!;
  const pool = new Pool({
    connectionString,
    ssl: getDatabaseSslConfig(connectionString),
  });
  attachDatabasePool(pool);

  return new PrismaClient({
    adapter: new PrismaPg(pool),
    // Prisma's own error log prints driver messages as they are; on EU only
    // the callers' logError summaries may reach the logs.
    log:
      process.env.NODE_ENV === "development"
        ? ["query", "error", "warn"]
        : isEuRegion
          ? []
          : ["error"],
  });
};

const globalForPrisma = globalThis as unknown as {
  prisma: ReturnType<typeof createPrismaClient> | undefined;
};

export const db = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
