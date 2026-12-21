/**
 * Pending Drizzle migrations of one database, read-only: the migrate-status
 * job of .github/workflows/deploy.yml (environment db-<region>-status, no
 * reviewers).
 *
 *   DATABASE_URL_RO=postgresql://... bun scripts/status.ts <us|eu|local>
 *
 * DATABASE_URL_RO is the read-only role deploy_ro on the region's session
 * pooler (docs/ops/migrations.md#read-only-role); connection rules per
 * target in scripts/guard.ts (us/eu: TLS verified against the Supabase CA,
 * checked on the client's socket). The pooler drops startup options, so the
 * role's own defaults bound this session: lock_timeout 5 s and
 * statement_timeout 60 s are checked (the app's owner role has none, so its
 * URL here fails).
 * Everything runs in a READ ONLY transaction.
 *
 * Compares drizzle/ with drizzle.__drizzle_migrations (scripts/history.ts)
 * and fails on any problem, a pending baseline on us/eu, or a pending
 * migration without its own timeouts, so a bad migration stops here,
 * before anyone is asked to approve migrate-apply. Writes
 * `pending_<target>=true|false` to $GITHUB_OUTPUT and the pending names to
 * $GITHUB_STEP_SUMMARY. Prints migration names, error classes and SQLSTATE
 * codes only (Actions logs are public).
 */
import { appendFileSync } from "node:fs";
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

// deploy_ro role defaults (docs/ops/migrations.md#read-only-role), in ms
const ROLE_TIMEOUTS = { lock_timeout: "5000", statement_timeout: "60000" };

const { target, config } = scriptConnection("status", "DATABASE_URL_RO");
const client = new pg.Client(config);

const appendTo = (file: string | undefined, text: string) => {
  if (file) appendFileSync(file, text);
};

try {
  const dir = migrationsDir(target, process.argv.slice(3));
  await client.connect();
  await client.query("BEGIN TRANSACTION READ ONLY");
  await assertTls(target, client);

  const { rows: settings } = await client.query<{
    name: string;
    setting: string;
  }>(
    "SELECT name, setting FROM pg_settings WHERE name IN ('lock_timeout', 'statement_timeout')",
  );
  const actual = Object.fromEntries(settings.map((s) => [s.name, s.setting]));
  const wrong = Object.entries(ROLE_TIMEOUTS).filter(
    ([name, value]) => actual[name] !== value,
  );
  if (wrong.length) {
    throw new ScriptError(
      `role timeouts not applied (${wrong.map(([name, value]) => `${name} ${actual[name] ?? "?"}, want ${value}`).join("; ")}): use the read-only role`,
    );
  }

  const local = readLocal(dir);
  const plan = planMigrations(local, await readRecorded(client), target);
  if (plan.problems.length) {
    throw new ScriptError(`history problems:\n  ${plan.problems.join("\n  ")}`);
  }
  const untimed = missingTimeouts(local, plan.pending);
  if (untimed.length) {
    throw new ScriptError(
      `migrations must start with SET lock_timeout and SET statement_timeout:\n  ${untimed.join("\n  ")}`,
    );
  }
  await client.query("ROLLBACK");

  console.log(
    `${target}: connection ok (${target === "local" ? "" : "TLS verified, "}lock_timeout ${ROLE_TIMEOUTS.lock_timeout} ms, statement_timeout ${ROLE_TIMEOUTS.statement_timeout} ms, read only)`,
  );
  appendTo(
    // eslint-disable-next-line turbo/no-undeclared-env-vars -- set by GitHub Actions
    process.env.GITHUB_OUTPUT,
    `pending_${target}=${plan.pending.length > 0}\n`,
  );
  if (!plan.pending.length) {
    console.log(`${target}: no pending migrations`);
  } else {
    console.log(`${target}: ${plan.pending.length} pending migration(s):`);
    for (const name of plan.pending) console.log(`  ${name}`);
    appendTo(
      // eslint-disable-next-line turbo/no-undeclared-env-vars -- set by GitHub Actions
      process.env.GITHUB_STEP_SUMMARY,
      [
        `### ${target.toUpperCase()}: ${plan.pending.length} pending migration(s)`,
        "",
        ...plan.pending.map((name) => `- \`${name}\``),
        "",
        `Before approving \`migrate-apply (${target})\`, take a restore point locally: \`scripts/ops/pg-dump.sh ${target}\` (docs/ops/migrations.md).`,
        "",
      ].join("\n"),
    );
  }
} catch (error) {
  console.error(`status: ${target}: ${errorSummary(error)}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
