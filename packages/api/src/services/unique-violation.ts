/**
 * A unique constraint violation (Postgres 23505 through Drizzle; Prisma's
 * P2002 before L4-07). Any constraint, as P2002 was: each caller's
 * statement can only break one.
 */
export { isUniqueViolation } from "@agentset/db/drizzle";
