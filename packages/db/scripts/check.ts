/**
 * G-db: `bun run db:check` (CI job `db`). Needs the slot's harness Postgres
 * (tooling/test-utils: source scripts/wt-env.sh <slot>; docker compose up).
 *
 *  1. `drizzle-kit check` = ok; `drizzle-kit generate --explain` = no_changes
 *     (schema.ts and drizzle/*\/snapshot.json agree, nothing to generate);
 *     drizzle/ holds only the baseline (until L4-02).
 *  2. fingerprint.sql's Prisma name list = prisma/migrations.
 *  3. Scratch database P built by `prisma migrate deploy`, D by migrate.ts
 *     from zero (run twice: the second applies nothing).
 *  4. fingerprint.sql on both: FP|schema and COUNT equal; P matches the
 *     committed expectations and passes every gate.
 *  5. Baseline rehearsal on P (the L4-02 procedure): baseline.ts records the
 *     baseline, migrate.ts then applies nothing, FP|schema unchanged.
 *
 * Until L4-10 the reference is the Prisma-built database; after it, a
 * committed fingerprint.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { getHarnessConfig, repoRoot } from "@agentset/test-utils/config";
import { databaseUrl } from "@agentset/test-utils/pg";

import {
  DRIZZLE_MIGRATIONS_DIR,
  migrationFolders,
  PRISMA_MIGRATIONS_DIR,
} from "./utils";

const DB_DIR = fileURLToPath(new URL("..", import.meta.url));
const FINGERPRINT_SQL = fileURLToPath(
  new URL("./fingerprint.sql", import.meta.url),
);
const COMPOSE_FILE = `${repoRoot}tooling/test-utils/compose.yml`;

const config = getHarnessConfig();
const prismaDb = `agentset_dbcheck_${config.slot}_prisma`;
const drizzleDb = `agentset_dbcheck_${config.slot}_drizzle`;

const failures: string[] = [];
const fail = (message: string, details: string[] = []) => {
  failures.push(message);
  console.error(`FAIL ${message}`);
  for (const line of details) console.error(`  ${line}`);
};
const pass = (message: string) => console.log(`ok   ${message}`);

/** Child env: no region, no inherited database URLs. */
const childEnv = (url?: string) => {
  const {
    DATABASE_URL: _database,
    DIRECT_URL: _direct,
    NEXT_PUBLIC_DEPLOYMENT_REGION: _region,
    ...env
  } = process.env;
  return url ? { ...env, DATABASE_URL: url, DIRECT_URL: url } : env;
};

const run = (command: string, args: string[], env = childEnv()) => {
  const result = spawnSync(command, args, {
    cwd: DB_DIR,
    env,
    encoding: "utf8",
  });
  return {
    ok: result.status === 0,
    stdout: result.stdout,
    output: `${result.stdout}${result.stderr}`.trim(),
  };
};

const drizzleKit = (args: string[]) => {
  const result = run("bun", ["x", "drizzle-kit", ...args, "--output", "json"]);
  const json = result.stdout.trim().split("\n").at(-1) ?? "";
  try {
    return JSON.parse(json) as { status?: string };
  } catch {
    return { status: `unparsable: ${result.output.slice(-500)}` };
  }
};

const admin = async (sql: string) => {
  const client = new pg.Client({
    connectionString: databaseUrl(config, "postgres"),
  });
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
};

const recreate = async (name: string) => {
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin(`CREATE DATABASE "${name}"`);
};

const fingerprint = (name: string) => {
  const args = ["-X", "-q", "-v", "ON_ERROR_STOP=1"];
  const psql =
    process.env.PSQL ??
    (spawnSync("psql", ["--version"]).status === 0 ? "psql" : undefined);
  const result = psql
    ? run(psql, [databaseUrl(config, name), ...args, "-f", FINGERPRINT_SQL])
    : // no local psql: the one in the harness container
      (() => {
        const docker = spawnSync(
          "docker",
          [
            "compose",
            "-f",
            COMPOSE_FILE,
            "exec",
            "-T",
            "postgres",
            "psql",
            "-U",
            config.pgUser,
            "-d",
            name,
            ...args,
            "-f",
            "-",
          ],
          { input: readFileSync(FINGERPRINT_SQL), encoding: "utf8" },
        );
        return {
          ok: docker.status === 0,
          stdout: docker.stdout,
          output: `${docker.stdout}${docker.stderr}`.trim(),
        };
      })();
  if (!result.ok) throw new Error(`fingerprint.sql failed on ${name}`);
  return result.stdout.split("\n").filter(Boolean);
};

const field = (lines: string[], prefix: string) =>
  lines.find((line) => line.startsWith(prefix));

const hashOf = (lines: string[], key: string) =>
  field(lines, `FP|${key}|`)?.split("|")[2];

const hashedLines = (lines: string[]) =>
  new Set(
    lines.filter((line) =>
      /^(TABLE|COLUMN|CONSTRAINT|FK|INDEX|ENUM|TYPE|FUNCTION|TRIGGER|POLICY|RULE)\|/.test(
        line,
      ),
    ),
  );

const expectGate = (lines: string[], gate: string, db: string) => {
  const line = field(lines, `GATE|${gate}|`);
  if (line?.startsWith(`GATE|${gate}|PASS`)) pass(`${db}: ${line}`);
  else fail(`${db}: ${line ?? `GATE|${gate} missing`}`);
};

// ---------------------------------------------------------------- 1. drizzle-kit
const check = drizzleKit(["check"]);
if (check.status === "ok") pass("drizzle-kit check: ok");
else fail(`drizzle-kit check: ${check.status}`);

const explain = drizzleKit(["generate", "--explain"]);
if (explain.status === "no_changes") pass("drizzle-kit generate: no_changes");
else
  fail(
    `drizzle-kit generate: ${explain.status} (schema.ts changed: regenerate the baseline, docs/ops/drizzle.md)`,
  );

// Until L4-02 baselines production, Prisma migrations stay the authority and
// a Prisma-built database equals "the baseline applied": a schema change
// regenerates the baseline instead of adding a Drizzle migration after it.
const drizzleFolders = migrationFolders(DRIZZLE_MIGRATIONS_DIR);
if (drizzleFolders.length === 1 && drizzleFolders[0]?.endsWith("_baseline")) {
  pass(`drizzle/ holds only the baseline (${drizzleFolders[0]})`);
} else {
  fail(
    "drizzle/ must hold only <ts>_baseline until L4-02 (regenerate it, docs/ops/drizzle.md)",
    drizzleFolders,
  );
}

// ---------------------------------------------------------------- 2. Prisma names
const prismaFolders = migrationFolders(PRISMA_MIGRATIONS_DIR);
const listed = [
  ...readFileSync(FINGERPRINT_SQL, "utf8").matchAll(/\('(\d{14}_\w+)'\)/g),
].map((match) => match[1]);
if (listed.join("\n") === prismaFolders.join("\n")) {
  pass(`fingerprint.sql lists the ${prismaFolders.length} Prisma migrations`);
} else {
  fail("fingerprint.sql Prisma names differ from prisma/migrations", [
    `missing: ${prismaFolders.filter((name) => !listed.includes(name)).join(", ") || "-"}`,
    `extra: ${listed.filter((name) => name && !prismaFolders.includes(name)).join(", ") || "-"}`,
  ]);
}

// ---------------------------------------------------------------- 3. build both
try {
  await recreate(prismaDb);
  await recreate(drizzleDb);

  const prisma = run(
    "bun",
    ["x", "prisma", "migrate", "deploy"],
    childEnv(databaseUrl(config, prismaDb)),
  );
  if (!prisma.ok) throw new Error(`prisma migrate deploy:\n${prisma.output}`);
  pass(`${prismaDb}: prisma migrate deploy (${prismaFolders.length})`);

  const migrateArgs = ["scripts/migrate.ts", "local"];
  const drizzleEnv = childEnv(databaseUrl(config, drizzleDb));
  const migrateOutput = (applied: number) =>
    `migrate: ${applied} applied, ${drizzleFolders.length} recorded (${drizzleFolders.join(", ")})`;
  for (const [attempt, applied] of [
    ["from zero", drizzleFolders.length],
    ["again", 0],
  ] as const) {
    const migrated = run("bun", migrateArgs, drizzleEnv);
    if (migrated.ok && migrated.output === migrateOutput(applied)) {
      pass(`${drizzleDb}: migrate.ts ${attempt}: ${migrated.output}`);
    } else fail(`${drizzleDb}: migrate.ts ${attempt}`, [migrated.output]);
  }

  // -------------------------------------------------------------- 4. fingerprints
  const fpPrisma = fingerprint(prismaDb);
  const fpDrizzle = fingerprint(drizzleDb);

  const schemaPrisma = hashOf(fpPrisma, "schema");
  const schemaDrizzle = hashOf(fpDrizzle, "schema");
  if (schemaPrisma && schemaPrisma === schemaDrizzle) {
    pass(`FP|schema equal: ${schemaPrisma}`);
  } else {
    const a = hashedLines(fpPrisma);
    const b = hashedLines(fpDrizzle);
    fail(
      `FP|schema differs: prisma ${schemaPrisma}, drizzle ${schemaDrizzle}`,
      [
        ...[...a].filter((line) => !b.has(line)).map((line) => `- ${line}`),
        ...[...b].filter((line) => !a.has(line)).map((line) => `+ ${line}`),
      ],
    );
  }

  const countPrisma = field(fpPrisma, "COUNT|");
  if (countPrisma && countPrisma === field(fpDrizzle, "COUNT|")) {
    pass(countPrisma);
  } else {
    fail("COUNT differs", [`${countPrisma}`, `${field(fpDrizzle, "COUNT|")}`]);
  }

  for (const key of ["schema", "prisma_names", "prisma_checksums"]) {
    const line = field(fpPrisma, `FP|${key}|`);
    if (line?.includes("|MATCH")) pass(`${prismaDb}: FP|${key} MATCH`);
    else
      fail(
        `${prismaDb}: FP|${key} does not match fingerprint.sql (update its EXPECTED_* value if the schema change is intended)`,
        [`${line}`],
      );
  }
  for (const gate of [
    "prisma_history",
    "drizzle_not_baselined",
    "no_unexpected_objects",
  ]) {
    expectGate(fpPrisma, gate, prismaDb);
  }
  expectGate(fpDrizzle, "no_unexpected_objects", drizzleDb);

  const drizzleRows = fpDrizzle
    .filter((line) => line.startsWith("DRIZZLE|row|"))
    .map((line) => line.split("|")[2]);
  if (drizzleRows.join(",") === drizzleFolders.join(",")) {
    pass(`${drizzleDb}: drizzle rows = drizzle/ folders`);
  } else fail(`${drizzleDb}: drizzle rows ${drizzleRows.join(",")}`);

  // -------------------------------------------------------------- 5. baseline rehearsal
  const prismaEnv = childEnv(databaseUrl(config, prismaDb));
  const baseline = run("bun", ["scripts/baseline.ts", "local"], prismaEnv);
  if (
    baseline.ok &&
    baseline.output === `baseline: recorded ${drizzleFolders[0]}`
  ) {
    pass(`${prismaDb}: ${baseline.output}`);
  } else fail(`${prismaDb}: baseline.ts`, [baseline.output]);

  const again = run("bun", ["scripts/baseline.ts", "local"], prismaEnv);
  if (!again.ok && again.output.includes("refused: databaseMigrations")) {
    pass(`${prismaDb}: baseline.ts refuses a second run`);
  } else fail(`${prismaDb}: second baseline.ts run`, [again.output]);

  // L4-02: after the baseline, migrate.ts applies nothing
  const afterBaseline = run("bun", migrateArgs, prismaEnv);
  if (afterBaseline.ok && afterBaseline.output === migrateOutput(0)) {
    pass(`${prismaDb}: migrate.ts after baseline: ${afterBaseline.output}`);
  } else fail(`${prismaDb}: migrate.ts after baseline`, [afterBaseline.output]);

  const fpBaselined = fingerprint(prismaDb);
  if (hashOf(fpBaselined, "schema") === schemaPrisma) {
    pass(`${prismaDb}: FP|schema unchanged after baseline + migrate`);
  } else fail(`${prismaDb}: FP|schema changed after baseline + migrate`);
  const baselined = field(fpBaselined, "GATE|drizzle_not_baselined|");
  if (baselined?.startsWith("GATE|drizzle_not_baselined|FAIL|rows=")) {
    pass(`${prismaDb}: ${baselined} (expected once baselined)`);
  } else fail(`${prismaDb}: ${baselined}`);
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await admin(`DROP DATABASE IF EXISTS "${prismaDb}" WITH (FORCE)`).catch(
    () => undefined,
  );
  await admin(`DROP DATABASE IF EXISTS "${drizzleDb}" WITH (FORCE)`).catch(
    () => undefined,
  );
}

if (failures.length > 0) {
  console.error(`\ndb:check: ${failures.length} failure(s)`);
  process.exit(1);
}
console.log("\ndb:check: passed");
