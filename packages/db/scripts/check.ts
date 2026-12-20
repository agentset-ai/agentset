/**
 * G-db: `bun run db:check` (CI job `db`). Needs the slot's harness Postgres
 * (tooling/test-utils: source scripts/wt-env.sh <slot>; docker compose up).
 *
 *  1. `drizzle-kit check` = ok; `drizzle-kit generate --explain` = no_changes
 *     (schema.ts and drizzle/*\/snapshot.json agree, nothing to generate).
 *     The first drizzle/ folder is the baseline; every later one starts with
 *     its own lock_timeout and statement_timeout (scripts/history.ts).
 *  2. fingerprint.sql's Prisma name list = scripts/prisma-history.ts =
 *     prisma/migrations (frozen, GR13).
 *  3. Scratch database P built by `prisma migrate deploy`, D by migrate.ts
 *     from zero (run twice: the second applies nothing).
 *  4. fingerprint.sql on P: matches the committed expectations, passes
 *     every gate.
 *  5. The production path on P (L4-02): baseline.ts records the baseline
 *     (public unchanged, a second run refuses), then migrate.ts applies the
 *     later folders, then nothing.
 *  6. FP|schema and COUNT of P, baselined and migrated, equal D's: a fresh
 *     database and a production one end up with the same schema.
 *  7. schema.prisma mirrors D (`prisma migrate diff`): the Prisma client
 *     reads every column until L4-10, so DDL during the GR13 freeze is
 *     authored in Drizzle and mirrored in schema.prisma.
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

import { missingTimeouts, readLocal } from "./history";
import { PRISMA_MIGRATION_NAMES } from "./prisma-history";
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

const countOf = (lines: string[]) =>
  Number(/\|tables=(\d+)/.exec(field(lines, "COUNT|") ?? "")?.[1] ?? 0);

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
    `drizzle-kit generate: ${explain.status} (schema.ts changed: generate a migration, docs/ops/migrations.md)`,
  );

// The baseline is recorded in production (L4-02) and never edited; schema
// changes are later folders, each bringing its own timeouts.
const drizzleFolders = migrationFolders(DRIZZLE_MIGRATIONS_DIR);
const [baselineFolder, ...laterFolders] = drizzleFolders;
if (baselineFolder?.endsWith("_baseline")) {
  pass(
    `drizzle/: ${baselineFolder} + ${laterFolders.length} later migration(s)`,
  );
} else {
  fail("the first drizzle/ folder must be <ts>_baseline", drizzleFolders);
}
const untimed = missingTimeouts(readLocal(), drizzleFolders);
if (untimed.length === 0) {
  pass("later migrations set lock_timeout and statement_timeout");
} else {
  fail(
    "migrations must start with SET lock_timeout and SET statement_timeout (docs/ops/migrations.md)",
    untimed,
  );
}

// ---------------------------------------------------------------- 2. Prisma names
const prismaFolders = migrationFolders(PRISMA_MIGRATIONS_DIR);
const listed = [
  ...readFileSync(FINGERPRINT_SQL, "utf8").matchAll(/\('(\d{14}_\w+)'\)/g),
].map((match) => match[1]);
for (const [what, names] of [
  ["fingerprint.sql", listed],
  ["scripts/prisma-history.ts", PRISMA_MIGRATION_NAMES],
] as const) {
  if (names.join("\n") === prismaFolders.join("\n")) {
    pass(`${what} lists the ${prismaFolders.length} Prisma migrations`);
  } else {
    fail(`${what} Prisma names differ from prisma/migrations`, [
      `missing: ${prismaFolders.filter((name) => !names.includes(name)).join(", ") || "-"}`,
      `extra: ${names.filter((name) => name && !prismaFolders.includes(name)).join(", ") || "-"}`,
    ]);
  }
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

  // -------------------------------------------------------------- 4. P as production
  const fpPrisma = fingerprint(prismaDb);
  const schemaPrisma = hashOf(fpPrisma, "schema");
  for (const key of ["schema", "prisma_names", "prisma_checksums"]) {
    const line = field(fpPrisma, `FP|${key}|`);
    if (line?.includes("|MATCH")) pass(`${prismaDb}: FP|${key} MATCH`);
    else
      fail(
        `${prismaDb}: FP|${key} does not match fingerprint.sql (Prisma's history is frozen: nothing may change it)`,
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

  // -------------------------------------------------------------- 5. production path
  const prismaEnv = childEnv(databaseUrl(config, prismaDb));
  const baseline = run("bun", ["scripts/baseline.ts", "local"], prismaEnv);
  if (
    baseline.ok &&
    baseline.output === `baseline: recorded ${baselineFolder}`
  ) {
    pass(`${prismaDb}: ${baseline.output}`);
  } else fail(`${prismaDb}: baseline.ts`, [baseline.output]);

  const again = run("bun", ["scripts/baseline.ts", "local"], prismaEnv);
  if (!again.ok && again.output.includes("refused: databaseMigrations")) {
    pass(`${prismaDb}: baseline.ts refuses a second run`);
  } else fail(`${prismaDb}: second baseline.ts run`, [again.output]);

  const fpBaselined = fingerprint(prismaDb);
  if (hashOf(fpBaselined, "schema") === schemaPrisma) {
    pass(`${prismaDb}: FP|schema unchanged by baseline.ts`);
  } else fail(`${prismaDb}: FP|schema changed by baseline.ts`);
  const baselined = field(fpBaselined, "GATE|drizzle_not_baselined|");
  if (baselined === "GATE|drizzle_not_baselined|FAIL|rows=1") {
    pass(`${prismaDb}: ${baselined} (expected once baselined)`);
  } else fail(`${prismaDb}: ${baselined}`);

  // what deploy.yml's migrate-apply does after L4-02: the later folders
  for (const [attempt, applied] of [
    ["after baseline", laterFolders.length],
    ["again", 0],
  ] as const) {
    const migrated = run("bun", migrateArgs, prismaEnv);
    if (migrated.ok && migrated.output === migrateOutput(applied)) {
      pass(`${prismaDb}: migrate.ts ${attempt}: ${migrated.output}`);
    } else fail(`${prismaDb}: migrate.ts ${attempt}`, [migrated.output]);
  }

  // -------------------------------------------------------------- 6. parity
  const fpProduction = fingerprint(prismaDb);
  const fpDrizzle = fingerprint(drizzleDb);
  const schemaProduction = hashOf(fpProduction, "schema");
  const schemaDrizzle = hashOf(fpDrizzle, "schema");
  if (schemaProduction && schemaProduction === schemaDrizzle) {
    pass(`FP|schema equal (production path, from zero): ${schemaDrizzle}`);
  } else if (!countOf(fpProduction) || !countOf(fpDrizzle)) {
    fail("FP|schema: a database has no tables (migrate.ts failed above)");
  } else {
    const a = hashedLines(fpProduction);
    const b = hashedLines(fpDrizzle);
    fail(
      `FP|schema differs: production path ${schemaProduction}, from zero ${schemaDrizzle}`,
      [
        ...[...a].filter((line) => !b.has(line)).map((line) => `- ${line}`),
        ...[...b].filter((line) => !a.has(line)).map((line) => `+ ${line}`),
      ],
    );
  }

  const countProduction = field(fpProduction, "COUNT|");
  if (countProduction && countProduction === field(fpDrizzle, "COUNT|")) {
    pass(countProduction);
  } else {
    fail("COUNT differs", [
      `${countProduction}`,
      `${field(fpDrizzle, "COUNT|")}`,
    ]);
  }
  expectGate(fpProduction, "no_unexpected_objects", prismaDb);
  expectGate(fpDrizzle, "no_unexpected_objects", drizzleDb);

  for (const [db, lines] of [
    [prismaDb, fpProduction],
    [drizzleDb, fpDrizzle],
  ] as const) {
    const rows = lines
      .filter((line) => line.startsWith("DRIZZLE|row|"))
      .map((line) => line.split("|")[2]);
    if (rows.join(",") === drizzleFolders.join(",")) {
      pass(`${db}: drizzle rows = drizzle/ folders`);
    } else fail(`${db}: drizzle rows ${rows.join(",")}`);
  }

  // -------------------------------------------------------------- 7. schema.prisma
  const diff = run(
    "bun",
    [
      "x",
      "prisma",
      "migrate",
      "diff",
      "--from-config-datasource",
      "--to-schema",
      "prisma/schema",
      "--exit-code",
    ],
    drizzleEnv,
  );
  if (diff.ok) pass(`schema.prisma mirrors ${drizzleDb}`);
  else
    fail(
      `schema.prisma differs from ${drizzleDb} (mirror the Drizzle change in prisma/schema, docs/ops/migrations.md)`,
      [diff.output],
    );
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
