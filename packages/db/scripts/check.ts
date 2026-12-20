/**
 * G-db: `bun run db:check` (CI job `db`). Needs the slot's harness Postgres
 * (tooling/test-utils: source scripts/wt-env.sh <slot>; docker compose up).
 *
 *  1. `drizzle-kit check` = ok; `drizzle-kit generate --explain` = no_changes
 *     (schema.ts and drizzle/*\/snapshot.json agree, nothing to generate).
 *     The first drizzle/ folder is the baseline; every later one starts with
 *     its own lock_timeout and statement_timeout (scripts/history.ts).
 *  2. fingerprint.sql's Prisma name list = scripts/prisma-history.ts.
 *  3. Scratch database D built by migrate.ts from zero (run twice: the
 *     second applies nothing).
 *  4. D's schema (fingerprint.sql catalog lines, COUNT, FP|schema) equals
 *     the committed test/schema.fingerprint. A migration PR regenerates it:
 *     `bun run db:check --write` (from packages/db), then commit the file.
 *  5. Scratch database P, a production database as Prisma left it: the
 *     baseline SQL run as is (it builds what the Prisma history built) plus
 *     Prisma's history table with the rows of scripts/prisma-history.ts.
 *     fingerprint.sql on P: FP|schema matches the Prisma-built expectation,
 *     every baseline gate passes (L4-02).
 *  6. The production path on P: baseline.ts records the baseline (public
 *     unchanged, a second run refuses), then migrate.ts applies the later
 *     folders, then nothing.
 *  7. FP|schema and COUNT of P, baselined and migrated, equal D's: a fresh
 *     database and a production one end up with the same schema.
 *
 * Until L4-10 the reference was a database built by `prisma migrate
 * deploy`; Prisma is gone, so the reference is the committed fingerprint.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { getHarnessConfig, repoRoot } from "@agentset/test-utils/config";
import { databaseUrl } from "@agentset/test-utils/pg";

import { missingTimeouts, readLocal } from "./history";
import { PRISMA_HISTORY, PRISMA_MIGRATION_NAMES } from "./prisma-history";
import { DRIZZLE_MIGRATIONS_DIR, migrationFolders } from "./utils";

const DB_DIR = fileURLToPath(new URL("..", import.meta.url));
const FINGERPRINT_SQL = fileURLToPath(
  new URL("./fingerprint.sql", import.meta.url),
);
const SCHEMA_FINGERPRINT = fileURLToPath(
  new URL("../test/schema.fingerprint", import.meta.url),
);
const COMPOSE_FILE = `${repoRoot}tooling/test-utils/compose.yml`;
const write = process.argv.includes("--write");

const config = getHarnessConfig();
const productionDb = `agentset_dbcheck_${config.slot}_production`;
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

const withClient = async (
  database: string,
  use: (client: pg.Client) => Promise<void>,
) => {
  const client = new pg.Client({
    connectionString: databaseUrl(config, database),
  });
  await client.connect();
  try {
    await use(client);
  } finally {
    await client.end();
  }
};

const admin = (sql: string) =>
  withClient("postgres", async (client) => {
    await client.query(sql);
  });

const recreate = async (name: string) => {
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin(`CREATE DATABASE "${name}"`);
};

/**
 * A production database before L4-02: the schema the 46 Prisma migrations
 * built (= the baseline SQL, which FP|schema checks below) and Prisma's
 * history table as `prisma migrate deploy` 7 left it.
 */
const buildPrismaEra = (name: string, baselineFolder: string) =>
  withClient(name, async (client) => {
    const sql = readFileSync(
      join(DRIZZLE_MIGRATIONS_DIR, baselineFolder, "migration.sql"),
      "utf8",
    );
    await client.query("BEGIN");
    for (const statement of sql.split("--> statement-breakpoint")) {
      if (statement.trim()) await client.query(statement);
    }
    await client.query(`
      CREATE TABLE public._prisma_migrations (
        id character varying(36) NOT NULL,
        checksum character varying(64) NOT NULL,
        finished_at timestamp with time zone,
        migration_name character varying(255) NOT NULL,
        logs text,
        rolled_back_at timestamp with time zone,
        started_at timestamp with time zone DEFAULT now() NOT NULL,
        applied_steps_count integer DEFAULT 0 NOT NULL,
        CONSTRAINT _prisma_migrations_pkey PRIMARY KEY (id)
      )`);
    await client.query(
      `INSERT INTO public._prisma_migrations
         (id, checksum, finished_at, migration_name, applied_steps_count)
       SELECT gen_random_uuid()::text, h.checksum, now(), h.name, 1
         FROM unnest($1::text[], $2::text[]) AS h(name, checksum)`,
      [
        PRISMA_HISTORY.map(([migration]) => migration),
        PRISMA_HISTORY.map(([, checksum]) => checksum),
      ],
    );
    await client.query("COMMIT");
  });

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

const CATALOG_LINE =
  /^(TABLE|COLUMN|CONSTRAINT|FK|INDEX|ENUM|TYPE|FUNCTION|TRIGGER|POLICY|RULE)\|/;

/** What test/schema.fingerprint holds: COUNT, FP|schema, catalog lines. */
const schemaLines = (lines: string[]) => [
  field(lines, "COUNT|") ?? "COUNT|missing",
  `FP|schema|${hashOf(lines, "schema") ?? "missing"}`,
  ...lines.filter((line) => CATALOG_LINE.test(line)),
];

const lineDiff = (before: string[], after: string[]) => {
  const a = new Set(before);
  const b = new Set(after);
  return [
    ...before.filter((line) => !b.has(line)).map((line) => `- ${line}`),
    ...after.filter((line) => !a.has(line)).map((line) => `+ ${line}`),
  ];
};

const FINGERPRINT_HEADER = `# Schema fingerprint of packages/db: scripts/fingerprint.sql on a database
# built by scripts/migrate.ts from zero (postgres:17). \`bun run db:check\`
# (G-db) compares; regenerate with \`bun run db:check --write\` in
# packages/db and commit it with the migration.
`;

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
const listed = [
  ...readFileSync(FINGERPRINT_SQL, "utf8").matchAll(/\('(\d{14}_\w+)'\)/g),
].map((match) => match[1] ?? "");
if (listed.join("\n") === PRISMA_MIGRATION_NAMES.join("\n")) {
  pass(`fingerprint.sql lists the ${listed.length} Prisma migrations`);
} else {
  fail(
    "fingerprint.sql Prisma names differ from scripts/prisma-history.ts",
    lineDiff([...PRISMA_MIGRATION_NAMES], listed),
  );
}

// ---------------------------------------------------------------- 3. D from zero
try {
  if (!baselineFolder) throw new Error("no baseline folder in drizzle/");
  await recreate(productionDb);
  await recreate(drizzleDb);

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

  // -------------------------------------------------------------- 4. committed fingerprint
  const fpDrizzle = fingerprint(drizzleDb);
  const actual = schemaLines(fpDrizzle);
  if (write) {
    writeFileSync(
      SCHEMA_FINGERPRINT,
      `${FINGERPRINT_HEADER}${actual.join("\n")}\n`,
    );
    pass(`wrote test/schema.fingerprint: ${actual[0]}`);
  }
  const committed = readFileSync(SCHEMA_FINGERPRINT, "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"));
  if (committed.join("\n") === actual.join("\n")) {
    pass(`${drizzleDb}: schema = test/schema.fingerprint (${actual[1]})`);
  } else {
    fail(
      `${drizzleDb}: schema differs from test/schema.fingerprint (a migration changed it: bun run db:check --write in packages/db, review the diff, commit it)`,
      lineDiff(committed, actual),
    );
  }

  // -------------------------------------------------------------- 5. P as production
  await buildPrismaEra(productionDb, baselineFolder);
  const fpPrismaEra = fingerprint(productionDb);
  const schemaPrismaEra = hashOf(fpPrismaEra, "schema");
  for (const key of ["schema", "prisma_names", "prisma_checksums"]) {
    const line = field(fpPrismaEra, `FP|${key}|`);
    if (line?.includes("|MATCH")) pass(`${productionDb}: FP|${key} MATCH`);
    else
      fail(
        `${productionDb}: FP|${key} does not match fingerprint.sql (the baseline and Prisma's history never change)`,
        [`${line}`],
      );
  }
  for (const gate of [
    "prisma_history",
    "drizzle_not_baselined",
    "no_unexpected_objects",
  ]) {
    expectGate(fpPrismaEra, gate, productionDb);
  }

  // -------------------------------------------------------------- 6. production path
  const productionEnv = childEnv(databaseUrl(config, productionDb));
  const baseline = run("bun", ["scripts/baseline.ts", "local"], productionEnv);
  if (
    baseline.ok &&
    baseline.output === `baseline: recorded ${baselineFolder}`
  ) {
    pass(`${productionDb}: ${baseline.output}`);
  } else fail(`${productionDb}: baseline.ts`, [baseline.output]);

  const again = run("bun", ["scripts/baseline.ts", "local"], productionEnv);
  if (!again.ok && again.output.includes("refused: databaseMigrations")) {
    pass(`${productionDb}: baseline.ts refuses a second run`);
  } else fail(`${productionDb}: second baseline.ts run`, [again.output]);

  const fpBaselined = fingerprint(productionDb);
  if (hashOf(fpBaselined, "schema") === schemaPrismaEra) {
    pass(`${productionDb}: FP|schema unchanged by baseline.ts`);
  } else fail(`${productionDb}: FP|schema changed by baseline.ts`);
  const baselined = field(fpBaselined, "GATE|drizzle_not_baselined|");
  if (baselined === "GATE|drizzle_not_baselined|FAIL|rows=1") {
    pass(`${productionDb}: ${baselined} (expected once baselined)`);
  } else fail(`${productionDb}: ${baselined}`);

  // what deploy.yml's migrate-apply does: the later folders
  for (const [attempt, applied] of [
    ["after baseline", laterFolders.length],
    ["again", 0],
  ] as const) {
    const migrated = run("bun", migrateArgs, productionEnv);
    if (migrated.ok && migrated.output === migrateOutput(applied)) {
      pass(`${productionDb}: migrate.ts ${attempt}: ${migrated.output}`);
    } else fail(`${productionDb}: migrate.ts ${attempt}`, [migrated.output]);
  }

  // -------------------------------------------------------------- 7. parity
  const fpProduction = fingerprint(productionDb);
  const schemaProduction = hashOf(fpProduction, "schema");
  const schemaDrizzle = hashOf(fpDrizzle, "schema");
  if (schemaProduction && schemaProduction === schemaDrizzle) {
    pass(`FP|schema equal (production path, from zero): ${schemaDrizzle}`);
  } else if (!countOf(fpProduction) || !countOf(fpDrizzle)) {
    fail("FP|schema: a database has no tables (migrate.ts failed above)");
  } else {
    fail(
      `FP|schema differs: production path ${schemaProduction}, from zero ${schemaDrizzle}`,
      lineDiff(schemaLines(fpProduction), actual),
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
  expectGate(fpProduction, "no_unexpected_objects", productionDb);
  expectGate(fpDrizzle, "no_unexpected_objects", drizzleDb);

  for (const [db, lines] of [
    [productionDb, fpProduction],
    [drizzleDb, fpDrizzle],
  ] as const) {
    const rows = lines
      .filter((line) => line.startsWith("DRIZZLE|row|"))
      .map((line) => line.split("|")[2]);
    if (rows.join(",") === drizzleFolders.join(",")) {
      pass(`${db}: drizzle rows = drizzle/ folders`);
    } else fail(`${db}: drizzle rows ${rows.join(",")}`);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
} finally {
  await admin(`DROP DATABASE IF EXISTS "${productionDb}" WITH (FORCE)`).catch(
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
