/**
 * Applies the pending migrations in drizzle/ to DIRECT_URL: all of them in
 * one transaction, matched by folder name (a late-merged, older-timestamped
 * folder still applies). Fresh databases (test harness, CI) run it from
 * zero; databases built by Prisma must be baselined first (baseline.ts).
 * Prisma stays the migration authority in production until L4-02.
 *
 *   DIRECT_URL=postgresql://... bun scripts/migrate.ts
 *
 * Use the direct/session URL, never the 6543 transaction pooler. TLS comes
 * from src/ssl.ts (EU: Supabase CA, host name verified). The pooler drops
 * startup options, so the timeouts are SET on the session. Prints migration
 * names and SQLSTATE codes only (Actions logs are public).
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

import { getDatabaseSslConfig } from "../src/ssl";
import { DRIZZLE_MIGRATIONS_DIR, errorSummary, ScriptError } from "./utils";

const url = process.env.DIRECT_URL;
if (!url) {
  console.error("migrate: DIRECT_URL is required");
  process.exit(1);
}

const client = new pg.Client({
  connectionString: url,
  ssl: getDatabaseSslConfig(url),
});

try {
  await client.connect();
  await client.query("SET lock_timeout = '10s'");
  await client.query("SET statement_timeout = '15min'");

  const recorded = async () => {
    const { rows } = await client.query<{ exists: boolean }>(
      "SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS exists",
    );
    if (!rows[0]?.exists) return [];
    const result = await client.query<{ name: string | null }>(
      "SELECT name FROM drizzle.__drizzle_migrations ORDER BY id",
    );
    return result.rows.map((row) => row.name ?? "?");
  };

  const before = await recorded();
  const result = await migrate(drizzle({ client }), {
    migrationsFolder: DRIZZLE_MIGRATIONS_DIR,
  });
  if (result && "exitCode" in result) {
    throw new ScriptError(`refused: ${result.exitCode}`);
  }
  const after = await recorded();
  console.log(
    `migrate: ${after.length - before.length} applied, ${after.length} recorded (${after.join(", ")})`,
  );
} catch (error) {
  console.error(`migrate: failed (${errorSummary(error)})`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
