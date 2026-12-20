/**
 * Applies the pending migrations in drizzle/ to DIRECT_URL: the
 * migrate-apply job of .github/workflows/deploy.yml (environment
 * db-<region>-prod, required reviewer), the test harness, db:check and
 * `bun db:deploy` (self-hosted deployments).
 * All pending folders run in one transaction, matched by folder name (a
 * late-merged, older-timestamped folder still applies).
 *
 *   DIRECT_URL=postgresql://... bun scripts/migrate.ts <us|eu|local|self-host>
 *
 * The target decides the connection rules (scripts/guard.ts): us and eu
 * need the region's session pooler URL (port 5432) and get TLS verified
 * against the Supabase CA, checked on the live connection; local (harness,
 * db:check) is loopback only; self-host is your own database, TLS as its
 * URL says (a Supabase host gets the Supabase CA, checked like us/eu).
 *
 * Before anything runs, the same checks as status.ts (scripts/history.ts):
 * no history problems, the baseline never runs on us/eu (production records
 * it with baseline.ts), every pending migration sets its own lock_timeout
 * and statement_timeout. The pooler drops startup options, so this session
 * SETs fallback timeouts too, and holds an advisory lock so two runs never
 * overlap. Afterwards nothing may be pending. Prints migration names and
 * SQLSTATE codes only (Actions logs are public).
 */
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

import { assertTls, scriptConnection } from "./guard";
import {
  migrationsDir,
  missingTimeouts,
  planMigrations,
  readLocal,
  readRecorded,
} from "./history";
import { errorSummary, ScriptError } from "./utils";

// session advisory lock key: the ASCII bytes of "agentset" as a bigint
const LOCK_KEY = "7018690069354734964";

const { target, config } = scriptConnection("migrate", "DIRECT_URL", {
  selfHost: true,
});
const client = new pg.Client(config);

try {
  const dir = migrationsDir(target, process.argv.slice(3));
  await client.connect();
  await assertTls(target, client, config);
  await client.query("SET lock_timeout = '10s'");
  await client.query("SET statement_timeout = '15min'");

  const { rows: locked } = await client.query<{ ok: boolean }>(
    "SELECT pg_try_advisory_lock($1::bigint) AS ok",
    [LOCK_KEY],
  );
  if (!locked[0]?.ok) {
    throw new ScriptError("another migrate run holds the migration lock");
  }

  const local = readLocal(dir);
  const before = planMigrations(local, await readRecorded(client), target);
  if (before.problems.length) {
    throw new ScriptError(
      `history problems:\n  ${before.problems.join("\n  ")}`,
    );
  }
  const untimed = missingTimeouts(local, before.pending);
  if (untimed.length) {
    throw new ScriptError(
      `migrations must start with SET lock_timeout and SET statement_timeout:\n  ${untimed.join("\n  ")}`,
    );
  }

  if (before.pending.length) {
    const result = await migrate(drizzle({ client }), {
      migrationsFolder: dir,
    });
    if (result && "exitCode" in result) {
      throw new ScriptError(`refused: ${result.exitCode}`);
    }
  }

  const recorded = await readRecorded(client);
  const after = planMigrations(local, recorded, target);
  if (after.pending.length || after.problems.length) {
    throw new ScriptError(
      `still pending after migrate: ${[...after.pending, ...after.problems].join(", ")}`,
    );
  }
  const names = recorded.rows.map((row) => row.name ?? "?");
  console.log(
    `migrate: ${before.pending.length} applied, ${names.length} recorded (${names.join(", ")})`,
  );
} catch (error) {
  console.error(`migrate: failed (${errorSummary(error)})`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
