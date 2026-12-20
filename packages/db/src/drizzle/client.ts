/**
 * `@agentset/db/drizzle`: the Drizzle client (drizzle-orm 1.0.0-rc.6, RQBv2)
 * beside the Prisma client until L4-10. Importing it has no side effects:
 * the caller injects the pg.Pool. Instances: `drizzleDb` from
 * `@agentset/db/client` (web, on the pool Prisma uses) and the run's `db`
 * from `@agentset/db/trigger` (Trigger.dev, Drizzle only since L4-06).
 *
 * Port rules R1–R10 (docs/ops/drizzle.md): use `opt()` / `EmptyFilter` for optional
 * filters, `{ eq: v }` for Date/array/JSON equality, `{ isNull: true }` for
 * null, never `AND: []`/`OR: []`, and `updateOrThrow` / `.returning()` where
 * Prisma threw P2025.
 */
import type { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import { relations } from "../schema/relations";

export const createDb = (pool: Pool) => drizzle({ client: pool, relations });

export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export * from "../schema/schema";
export { relations } from "../schema/relations";
export * from "./errors";
export * from "./helpers";
