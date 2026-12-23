/**
 * ONE-OFF per database built by Prisma (US prod, EU prod, each long-lived
 * dev or self-hosted database): records drizzle/<first folder> (the
 * baseline) as applied WITHOUT running it, so migrate.ts only applies later
 * folders.
 *
 * Production (us, eu): run only after scripts/fingerprint.sql showed
 * `FP|schema …|MATCH` and every `GATE|…|PASS` for this database (L4-02,
 * docs/ops/migrations.md). Checked here as well, every target:
 *   - every migration in scripts/prisma-history.ts finished, no others; a
 *     rolled-back attempt only next to a later finished one (`prisma migrate
 *     resolve --rolled-back`, then deploy);
 *   - drizzle.__drizzle_migrations absent or empty.
 * Works after later Drizzle migrations exist too: only the baseline folder is
 * copied to a temp dir, so migrate({ init: true }) sees one local migration.
 *
 *   DIRECT_URL=postgresql://... bun scripts/baseline.ts <us|eu|local|self-host>
 *
 * Connection rules per target as in migrate.ts (scripts/guard.ts): us and eu
 * get TLS verified against the Supabase CA, checked on the live connection.
 *
 * Rollback (no DDL ran):
 *   DELETE FROM drizzle.__drizzle_migrations WHERE name = '<ts>_baseline';
 */
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

import { assertTls, scriptConnection } from "./guard";
import { PRISMA_MIGRATION_NAMES } from "./prisma-history";
import {
  DRIZZLE_MIGRATIONS_DIR,
  errorSummary,
  migrationFolders,
  ScriptError,
} from "./utils";

const { target, config } = scriptConnection("baseline", "DIRECT_URL", {
  selfHost: true,
});

const [baseline] = migrationFolders(DRIZZLE_MIGRATIONS_DIR);
if (!baseline?.endsWith("_baseline")) {
  console.error("baseline: the first drizzle/ folder must be <ts>_baseline");
  process.exit(1);
}

const client = new pg.Client(config);
const tmp = mkdtempSync(join(tmpdir(), "drizzle-baseline-"));

try {
  await client.connect();
  assertTls(target, client, config);
  await client.query("SET lock_timeout = '10s'");
  await client.query("SET statement_timeout = '60s'");

  const { rows: prismaRows } = await client.query<{
    migration_name: string;
    finished: boolean;
    rolled_back: boolean;
  }>(
    `SELECT migration_name,
            finished_at IS NOT NULL AS finished,
            rolled_back_at IS NOT NULL AS rolled_back
       FROM public._prisma_migrations`,
  );
  const expected = [...PRISMA_MIGRATION_NAMES].sort();
  const applied = prismaRows
    .filter((row) => row.finished && !row.rolled_back)
    .map((row) => row.migration_name)
    .sort();
  const appliedNames = new Set(applied);
  const bad = prismaRows.filter((row) =>
    row.rolled_back ? !appliedNames.has(row.migration_name) : !row.finished,
  ).length;
  if (bad > 0 || applied.join("\n") !== expected.join("\n")) {
    throw new ScriptError(
      `prisma history differs from scripts/prisma-history.ts (applied ${applied.length}, expected ${expected.length}, unfinished or rolled back ${bad})`,
    );
  }

  cpSync(join(DRIZZLE_MIGRATIONS_DIR, baseline), join(tmp, baseline), {
    recursive: true,
  });
  // `init` is honoured by the rc.6 migrator (the `drizzle-kit pull --init`
  // path) but missing from the public MigrationConfig type. It refuses with
  // { exitCode } when the table has rows or the folder has >1 migration.
  const result = await migrate(drizzle({ client }), {
    migrationsFolder: tmp,
    init: true,
  } as Parameters<typeof migrate>[1]);
  if (result && "exitCode" in result) {
    throw new ScriptError(`refused: ${result.exitCode}`);
  }

  const { rows } = await client.query<{ name: string | null }>(
    "SELECT name FROM drizzle.__drizzle_migrations ORDER BY id",
  );
  if (rows.length !== 1 || rows[0]?.name !== baseline) {
    throw new ScriptError(
      `unexpected rows: ${rows.map((row) => row.name).join(", ")}`,
    );
  }
  console.log(`baseline: recorded ${baseline}`);
} catch (error) {
  console.error(`baseline: failed (${errorSummary(error)})`);
  process.exitCode = 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
  await client.end().catch(() => undefined);
}
