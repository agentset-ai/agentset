/**
 * Prisma migrations for one region, run from the repo root by
 * .github/workflows/deploy.yml:
 *
 *   bun scripts/ci/db-migrate.ts status <us|eu>   pending check (read-only role)
 *   bun scripts/ci/db-migrate.ts apply <us|eu>    prisma migrate deploy
 *
 * DB_URL is the region's session pooler URL (port 5432, IPv4) without TLS or
 * `options` parameters. On EU this script adds TLS verified against the CA in
 * packages/db/src/ssl.ts and checks it on a live connection before Prisma
 * runs. Prisma's schema engine ignores libpq's sslrootcert/verify-full: the CA
 * goes in `sslcert` with `sslaccept=strict` (which also checks the host name).
 *
 * Timeouts: the Supabase pooler drops startup options (URL `options`,
 * PGOPTIONS), so they cannot be set per connection. The read-only role has
 * them as role defaults (checked by the guard); apply runs as the app's owner
 * role, so every pending migration must SET lock_timeout and
 * statement_timeout itself (checked before anything runs).
 *
 * Actions logs are public and Prisma's output includes the database host, so
 * only migration names, Prisma error codes and SQLSTATE codes are printed.
 */
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const MIGRATION_NAME = /\b\d{14}_[A-Za-z0-9_]+\b/g;
const GUARD_PREFIX = "deploy guard:";
const DB_PACKAGE_DIR = path.resolve(import.meta.dirname, "../../packages/db");

// URL parameters this script owns: TLS (libpq and Prisma names) and options
const RESERVED_PARAMS = [
  "ssl",
  "sslmode",
  "sslrootcert",
  "sslcert",
  "sslkey",
  "sslaccept",
  "sslidentity",
  "sslpassword",
  "options",
];

function fail(message: string, details: string[] = []): never {
  console.error(`::error::${message}`);
  for (const line of details) console.error(`  ${line}`);
  process.exit(1);
}

const [mode, region] = process.argv.slice(2);
if (
  (mode !== "status" && mode !== "apply") ||
  (region !== "us" && region !== "eu")
) {
  fail("usage: bun scripts/ci/db-migrate.ts <status|apply> <us|eu>");
}

// Region modules read NEXT_PUBLIC_DEPLOYMENT_REGION at load: set it first
process.env.NEXT_PUBLIC_DEPLOYMENT_REGION = region;
const { getDatabaseSslConfig } = await import("@agentset/db/ssl");
const { EU_DATABASE_HOST_PATTERN } =
  await import("@agentset/utils/region-guard");

// deploy_ro role defaults (docs/ops/migrations.md), in ms
const STATUS_TIMEOUTS = { lock: "5000", statement: "60000" };

const stripAnsi = (text: string) =>
  text.replace(new RegExp(String.raw`\u001b\[[0-9;]*m`, "g"), "");

/** Safe-to-print facts from Prisma output: names and codes, never messages. */
const summarize = (output: string) => {
  const lines: string[] = [];
  const codes = new Set(output.match(/\bP\d{4}\b/g));
  if (codes.size) lines.push(`Prisma error codes: ${[...codes].join(", ")}`);
  const sqlStates = new Set(
    [...output.matchAll(/Database error code: (\w+)/g)].map((m) => m[1]),
  );
  if (sqlStates.size) lines.push(`SQLSTATE: ${[...sqlStates].join(", ")}`);
  for (const match of output.matchAll(/deploy guard: [a-z ,]+/g)) {
    lines.push(match[0]);
  }
  const names = new Set(output.match(MIGRATION_NAME));
  if (names.size) lines.push(`Migrations mentioned: ${[...names].join(", ")}`);
  return lines.length ? lines : ["no details (output withheld: public logs)"];
};

const buildUrl = (raw: string | undefined, tempDir: string) => {
  if (!raw) fail("DB_URL is not set");

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail("DB_URL is not a valid URL");
  }

  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    fail("DB_URL must be a postgresql:// URL");
  }

  const reserved = RESERVED_PARAMS.find((p) => url.searchParams.has(p));
  if (reserved) {
    fail(`DB_URL must not set ${reserved}: TLS and timeouts are added here`);
  }

  const isEuHost = EU_DATABASE_HOST_PATTERN.test(url.hostname);
  if (region === "eu" && !isEuHost) {
    fail("EU: DB_URL does not point to an EU region host");
  }
  if (region === "us" && isEuHost) {
    fail("US: DB_URL points to an EU region host");
  }

  if (url.port === "6543") {
    fail(
      "DB_URL uses the transaction pooler (6543): use the session pooler (5432)",
    );
  }

  if (region === "eu") {
    const ca = getDatabaseSslConfig(raw)?.ca;
    if (typeof ca !== "string") {
      fail("EU: no CA for this host in packages/db/src/ssl.ts");
    }
    const caFile = path.join(tempDir, "db-ca.crt");
    writeFileSync(caFile, ca, { mode: 0o600 });
    url.searchParams.set("sslmode", "require");
    url.searchParams.set("sslcert", caFile);
    url.searchParams.set("sslaccept", "strict");
  }

  return url.toString();
};

const tempDir = mkdtempSync(
  path.join(process.env.RUNNER_TEMP || tmpdir(), "db-migrate-"),
);
process.on("exit", () => rmSync(tempDir, { recursive: true, force: true }));

const directUrl = buildUrl(process.env.DB_URL, tempDir);

const prisma = (args: string[], input?: string) => {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DIRECT_URL: directUrl,
    PRISMA_HIDE_UPDATE_MESSAGE: "1",
    CHECKPOINT_DISABLE: "1",
    NO_COLOR: "1",
  };
  delete env.DB_URL;
  delete env.PRISMA_MODE; // prisma.config.ts reads DATABASE_URL in generate mode

  const result = spawnSync("bun", ["run", "prisma", ...args], {
    cwd: DB_PACKAGE_DIR,
    env,
    input,
    encoding: "utf8",
    timeout: 30 * 60_000,
  });
  if (result.error) fail(`could not run prisma ${args.join(" ")}`);

  return {
    code: result.status,
    output: stripAnsi(`${result.stdout}\n${result.stderr}`),
  };
};

// Checks the connection Prisma will use: role timeouts (status), TLS on EU
const guard = () => {
  const sql = `DO $$
BEGIN
  IF ${mode === "status"} AND (
    (SELECT setting FROM pg_settings WHERE name = 'lock_timeout') <> '${STATUS_TIMEOUTS.lock}'
    OR (SELECT setting FROM pg_settings WHERE name = 'statement_timeout') <> '${STATUS_TIMEOUTS.statement}') THEN
    RAISE EXCEPTION '${GUARD_PREFIX} session timeouts not applied';
  END IF;
  IF ${region === "eu"} AND NOT coalesce(
    (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false) THEN
    RAISE EXCEPTION '${GUARD_PREFIX} connection is not using TLS';
  END IF;
END $$;`;

  const { code, output } = prisma(["db", "execute", "--stdin"], sql);
  if (code !== 0)
    fail(`${region}: connection checks failed`, summarize(output));
  const checks = [
    mode === "status" &&
      `lock_timeout ${STATUS_TIMEOUTS.lock}ms, statement_timeout ${STATUS_TIMEOUTS.statement}ms`,
    region === "eu" && "TLS verified",
  ].filter(Boolean);
  console.log(
    `${region}: connection ok${checks.length ? ` (${checks.join(", ")})` : ""}`,
  );
};

// Leading SET statements of a migration, comments and blank lines skipped
const leadingSets = (sql: string) => {
  const names = new Set<string>();
  const body = sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  for (const statement of body.split(";")) {
    const match = /^\s*SET\s+(?:SESSION\s+)?(\w+)/i.exec(statement);
    if (!match) {
      if (statement.trim()) break;
      continue;
    }
    names.add(match[1].toLowerCase());
  }
  return names;
};

// apply runs as the owner role, which has no timeouts of its own
const requireTimeouts = (pending: string[]) => {
  const missing = pending.filter((name) => {
    const file = path.join(
      DB_PACKAGE_DIR,
      "prisma/migrations",
      name,
      "migration.sql",
    );
    const sets = leadingSets(readFileSync(file, "utf8"));
    return !sets.has("lock_timeout") || !sets.has("statement_timeout");
  });
  if (missing.length) {
    fail(
      `${region}: migrations must start with SET lock_timeout and SET statement_timeout`,
      missing,
    );
  }
};

const readPending = () => {
  const { code, output } = prisma(["migrate", "status"]);

  if (code === 0 && output.includes("Database schema is up to date!")) {
    return [];
  }

  const header = /^Following migrations? have not yet been applied:$/m.exec(
    output,
  );
  // Diverged histories also list unapplied names: never treat them as pending
  if (code === 1 && header && !output.includes("are different")) {
    const pending: string[] = [];
    for (const line of output.slice(header.index).split("\n").slice(1)) {
      const name = line.trim();
      if (!/^\d{14}_[A-Za-z0-9_]+$/.test(name)) break;
      pending.push(name);
    }
    if (pending.length) return pending;
  }

  return fail(`${region}: prisma migrate status failed`, summarize(output));
};

const appendTo = (file: string | undefined, text: string) => {
  if (file) appendFileSync(file, text);
};

guard();

if (mode === "status") {
  const pending = readPending();
  requireTimeouts(pending);
  appendTo(
    process.env.GITHUB_OUTPUT,
    `pending_${region}=${pending.length > 0}\n`,
  );

  if (!pending.length) {
    console.log(`${region}: no pending migrations`);
  } else {
    console.log(`${region}: ${pending.length} pending migration(s):`);
    for (const name of pending) console.log(`  ${name}`);
    appendTo(
      process.env.GITHUB_STEP_SUMMARY,
      [
        `### ${region.toUpperCase()}: ${pending.length} pending migration(s)`,
        "",
        ...pending.map((name) => `- \`${name}\``),
        "",
        `Before approving \`migrate-apply (${region})\`, take a restore point locally: \`scripts/ops/pg-dump.sh ${region}\` (docs/ops/migrations.md).`,
        "",
      ].join("\n"),
    );
  }
} else {
  requireTimeouts(readPending());
  const { code, output } = prisma(["migrate", "deploy"]);
  if (code !== 0) {
    fail(`${region}: prisma migrate deploy failed`, summarize(output));
  }

  const applied = [...new Set(output.match(MIGRATION_NAME))];
  console.log(
    applied.length
      ? `${region}: applied ${applied.join(", ")}`
      : `${region}: no pending migrations`,
  );

  const pending = readPending();
  if (pending.length) fail(`${region}: still pending after deploy`, pending);
  console.log(`${region}: database schema is up to date`);
}
