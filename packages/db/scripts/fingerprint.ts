/**
 * Runs scripts/fingerprint.sql with psql against one database, under the
 * connection rules of scripts/guard.ts: the L4-02 baseline gate, run
 * locally with the read-only role (docs/ops/migrations.md#baseline).
 *
 *   DATABASE_URL_RO=postgresql://... bun scripts/fingerprint.ts <us|eu|local> [--out <file>]
 *
 * us/eu: psql verifies TLS against the Supabase CA in src/ssl.ts
 * (sslmode=verify-full, host name included); the password goes through a
 * temporary passfile, never argv. The full output goes to --out (default
 * ~/agentset-backups/fp-<target>-<UTC timestamp>.txt) and stays on this
 * machine: it names the database and its extensions. Printed: the server
 * version, COUNT, FP and GATE lines, and the baseline gate verdict.
 * `PSQL=<path>` picks the client (psql >= 10).
 */
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { scriptConnection } from "./guard";
import { errorSummary, ScriptError } from "./utils";

const FINGERPRINT_SQL = fileURLToPath(
  new URL("./fingerprint.sql", import.meta.url),
);

// what L4-02 needs before baseline.ts may run
const BASELINE_GATE = [
  /^FP\|schema\|.*\|MATCH$/,
  /^FP\|prisma_names\|.*\|MATCH$/,
  /^GATE\|prisma_history\|PASS/,
  /^GATE\|drizzle_not_baselined\|PASS/,
  /^GATE\|no_unexpected_objects\|PASS/,
];

const { target, config } = scriptConnection("fingerprint", "DATABASE_URL_RO");
const work = mkdtempSync(join(tmpdir(), "agentset-fingerprint-"));

try {
  const args = process.argv.slice(3);
  if (args.length && (args[0] !== "--out" || !args[1] || args.length > 2)) {
    throw new ScriptError(`unexpected arguments: ${args.join(" ")}`);
  }
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  const out =
    args[1] ??
    join(homedir(), "agentset-backups", `fp-${target}-${stamp}Z.txt`);
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });

  const url = new URL(config.connectionString ?? "");
  const port = url.port || "5432";
  const database = decodeURIComponent(url.pathname.slice(1)) || "postgres";
  const user = decodeURIComponent(url.username);
  const escape = (value: string) => value.replace(/[\\:]/g, (c) => `\\${c}`);
  const passfile = join(work, "pgpass");
  writeFileSync(
    passfile,
    `${[url.hostname, port, database, user, decodeURIComponent(url.password)].map(escape).join(":")}\n`,
    { mode: 0o600 },
  );

  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    PGHOST: url.hostname,
    PGPORT: port,
    PGUSER: user,
    PGDATABASE: database,
    PGPASSFILE: passfile,
    PGAPPNAME: "agentset-fingerprint",
    PGCONNECT_TIMEOUT: "15",
    PGSSLMODE: "disable",
  };
  const ca =
    typeof config.ssl === "object" && typeof config.ssl.ca === "string"
      ? config.ssl.ca
      : undefined;
  if (target !== "local") {
    if (!ca) throw new ScriptError(`${target}: no CA`);
    const caFile = join(work, "ca.crt");
    writeFileSync(caFile, ca, { mode: 0o600 });
    env.PGSSLMODE = "verify-full";
    env.PGSSLROOTCERT = caFile;
  }

  const psql = process.env.PSQL ?? "psql";
  const result = spawnSync(
    psql,
    [
      "-X",
      "-q",
      "-w",
      "-v",
      "ON_ERROR_STOP=1",
      "-f",
      FINGERPRINT_SQL,
      "-o",
      out,
    ],
    { env, encoding: "utf8" },
  );
  if (result.error) throw new ScriptError(`could not run ${psql}`);
  if (result.status !== 0) {
    // psql names the host: local terminal only
    if (!process.env.CI) console.error(result.stderr.trim());
    throw new ScriptError(`psql exited ${result.status}`);
  }

  const lines = readFileSync(out, "utf8").split("\n").filter(Boolean);
  console.log(`fingerprint: ${target} → ${out}`);
  for (const line of lines) {
    if (/^(INFO\|server_version_num|COUNT\||FP\||GATE\|)/.test(line)) {
      console.log(`  ${line}`);
    }
  }
  const missing = BASELINE_GATE.filter(
    (pattern) => !lines.some((line) => pattern.test(line)),
  );
  console.log(
    missing.length
      ? `baseline gate: FAIL (${missing.length} of ${BASELINE_GATE.length} required lines missing; expected once baselined: drizzle_not_baselined)`
      : "baseline gate: PASS",
  );
} catch (error) {
  console.error(`fingerprint: ${target}: ${errorSummary(error)}`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
