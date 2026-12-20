/**
 * `@agentset/db`: the Drizzle schema, `createDb(pool)` (drizzle-orm
 * 1.0.0-rc.6, RQBv2), the query helpers and the Postgres error helpers.
 * Importing it has no side effects: the caller injects the pg.Pool.
 * Instances: `db` from `@agentset/db/client` (web) and the run's `db` from
 * `@agentset/db/trigger` (Trigger.dev).
 *
 * Port rules R1–R10 (docs/ops/drizzle.md): use `opt()` / `EmptyFilter` for optional
 * filters, `{ eq: v }` for Date/array/JSON equality, `{ isNull: true }` for
 * null, never `AND: []`/`OR: []`, and `updateOrThrow` / `.returning()` where
 * a missing row must fail.
 */
import type { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";

import { relations } from "./schema/relations";

export const createDb = (pool: Pool) => drizzle({ client: pool, relations });

export type Db = ReturnType<typeof createDb>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type DbOrTx = Db | Tx;

export * from "./schema/schema";
export { relations } from "./schema/relations";
export * from "./errors";
export * from "./helpers";
