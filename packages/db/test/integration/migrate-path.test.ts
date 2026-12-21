/**
 * The deploy.yml migrate path (L4-02), run the way the workflow runs it:
 * `bun scripts/status.ts <target>` with DATABASE_URL_RO (read-only role,
 * set up with the grants from docs/ops/migrations.md) and
 * `bun scripts/migrate.ts <target>` with DIRECT_URL, CI=true, GITHUB_OUTPUT
 * and GITHUB_STEP_SUMMARY files, against scratch databases on the slot's
 * harness Postgres. us/eu need a Supabase host, so the URL-level negatives
 * stop before connecting (no test ever reaches a remote host) and the TLS
 * checks run against the harness (no TLS). TLS verify-full against a TLS
 * server: test/tls/run.sh (docker).
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getHarnessConfig, getWorkerId } from "@agentset/test-utils/config";
import { databaseUrl } from "@agentset/test-utils/pg";

import { assertTls, clientConfig } from "../../scripts/guard";
import { PRISMA_MIGRATION_NAMES } from "../../scripts/prisma-history";
import { DRIZZLE_MIGRATIONS_DIR, migrationFolders } from "../../scripts/utils";

const DB_DIR = fileURLToPath(new URL("../..", import.meta.url));
const config = getHarnessConfig();
const prefix = `agentset_migpath_${config.slot}_w${getWorkerId()}`;
const role = `${prefix}_ro`;
const rolePassword = "migpath";
const folders = migrationFolders(DRIZZLE_MIGRATIONS_DIR);
const [baseline] = folders;
const dropFolder = (suffix: string) => {
  const folder = folders.find((name) => name.endsWith(suffix));
  if (!folder) throw new Error(`no drizzle/ folder *${suffix}`);
  return folder;
};
// GR7 two-step drop of `connection` + namespace."keywordEnabled"
const dropStep1 = dropFolder("_drop_connection_keyword_step1");
const dropStep2 = dropFolder("_drop_connection_keyword");

const EU_SUPABASE =
  "postgresql://u:p@aws-0-eu-central-1.pooler.supabase.com:5432/postgres";

const databases: string[] = [];
const tempDirs: string[] = [];

const admin = async <T>(
  sql: string,
  database = "postgres",
): Promise<pg.QueryResult<T & pg.QueryResultRow>> => {
  const client = new pg.Client({
    connectionString: databaseUrl(config, database),
  });
  await client.connect();
  try {
    return await client.query<T & pg.QueryResultRow>(sql);
  } finally {
    await client.end();
  }
};

const ownerUrl = (database: string) => databaseUrl(config, database);
const roleUrl = (database: string) =>
  ownerUrl(database).replace(
    `//${encodeURIComponent(config.pgUser)}:${encodeURIComponent(config.pgPassword)}@`,
    `//${role}:${rolePassword}@`,
  );

/** A fresh empty database the read-only role may connect to. */
const scratchDatabase = async () => {
  const name = `${prefix}_${databases.length}`;
  databases.push(name);
  await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin(`CREATE DATABASE "${name}"`);
  await admin(`GRANT CONNECT ON DATABASE "${name}" TO "${role}"`);
  await admin(`GRANT USAGE ON SCHEMA public TO "${role}"`, name);
  return name;
};

/** The runbook's grants once the drizzle schema exists (after baseline.ts). */
const grantHistory = (database: string) =>
  admin(
    `GRANT USAGE ON SCHEMA drizzle TO "${role}";
     GRANT SELECT ON drizzle.__drizzle_migrations TO "${role}";`,
    database,
  );

interface Run {
  code: number | null;
  output: string;
  githubOutput: string;
  summary: string;
}

const run = (
  script: "status" | "migrate" | "baseline",
  args: string[],
  url: string,
): Run => {
  const dir = mkdtempSync(join(tmpdir(), "migpath-run-"));
  tempDirs.push(dir);
  const githubOutput = join(dir, "output");
  const summary = join(dir, "summary");
  writeFileSync(githubOutput, "");
  writeFileSync(summary, "");
  const result = spawnSync("bun", [`scripts/${script}.ts`, ...args], {
    cwd: DB_DIR,
    // what the workflow step gets: one URL variable, CI, the GitHub files
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CI: "true",
      GITHUB_OUTPUT: githubOutput,
      GITHUB_STEP_SUMMARY: summary,
      [script === "status" ? "DATABASE_URL_RO" : "DIRECT_URL"]: url,
    },
    encoding: "utf8",
  });
  return {
    code: result.status,
    output: `${result.stdout}${result.stderr}`.trim(),
    githubOutput: readFileSync(githubOutput, "utf8"),
    summary: readFileSync(summary, "utf8"),
  };
};

const status = (database: string, ...args: string[]) =>
  run("status", ["local", ...args], roleUrl(database));
const migrate = (database: string, ...args: string[]) =>
  run("migrate", ["local", ...args], ownerUrl(database));

/** drizzle/ plus extra folders, in a temp dir. */
const migrationsWith = (extra: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "migpath-drizzle-"));
  tempDirs.push(dir);
  for (const folder of folders) {
    cpSync(join(DRIZZLE_MIGRATIONS_DIR, folder), join(dir, folder), {
      recursive: true,
    });
  }
  for (const [name, sql] of Object.entries(extra)) {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, "migration.sql"), sql);
  }
  return dir;
};

/** drizzle/ up to and including `last`, in a temp dir. */
const migrationsThrough = (last: string) => {
  const dir = mkdtempSync(join(tmpdir(), "migpath-through-"));
  tempDirs.push(dir);
  for (const folder of folders.slice(0, folders.indexOf(last) + 1)) {
    cpSync(join(DRIZZLE_MIGRATIONS_DIR, folder), join(dir, folder), {
      recursive: true,
    });
  }
  return dir;
};

/** The baseline folder alone: what production ran up to L4-02. */
const baselineOnly = () => migrationsThrough(`${baseline}`);

const recordedNames = async (database: string) =>
  (
    await admin<{ name: string }>(
      "SELECT name FROM drizzle.__drizzle_migrations ORDER BY id",
      database,
    )
  ).rows.map((row) => row.name);

const hasColumn = async (database: string, column: string) =>
  (
    await admin(
      `SELECT 1 FROM information_schema.columns
        WHERE table_name = 'namespace' AND column_name = '${column}'`,
      database,
    )
  ).rowCount === 1;

const TIMEOUTS =
  "SET lock_timeout = '5s';\nSET statement_timeout = '1min';\n--> statement-breakpoint\n";

beforeAll(async () => {
  await admin(`DROP ROLE IF EXISTS "${role}"`);
  // docs/ops/migrations.md#read-only-role, per database grants below
  await admin(
    `CREATE ROLE "${role}" LOGIN PASSWORD '${rolePassword}';
     ALTER ROLE "${role}" SET default_transaction_read_only = on;
     ALTER ROLE "${role}" SET lock_timeout = '5000';
     ALTER ROLE "${role}" SET statement_timeout = '60000';`,
  );
});

afterAll(async () => {
  for (const name of databases) {
    await admin(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  }
  await admin(`DROP ROLE IF EXISTS "${role}"`);
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("status → migrate → status", () => {
  it("fresh database: pending, applied, then up to date with the runbook grants", async () => {
    const db = await scratchDatabase();

    const before = status(db);
    expect(before.code, before.output).toBe(0);
    expect(before.output).toContain(
      `local: ${folders.length} pending migration(s):`,
    );
    expect(before.githubOutput).toBe("pending_local=true\n");
    expect(before.summary).toContain(`- \`${baseline}\``);
    expect(before.summary).toContain("scripts/ops/pg-dump.sh local");

    const applied = migrate(db);
    expect(applied.code, applied.output).toBe(0);
    expect(applied.output).toBe(
      `migrate: ${folders.length} applied, ${folders.length} recorded (${folders.join(", ")})`,
    );

    // the drizzle schema now exists; the read-only role needs the grants
    const denied = status(db);
    expect(denied.code).toBe(1);
    expect(denied.output).toContain("no USAGE on schema drizzle");
    expect(denied.githubOutput).toBe("");

    await grantHistory(db);
    const after = status(db);
    expect(after.code, after.output).toBe(0);
    expect(after.output).toContain("local: no pending migrations");
    expect(after.githubOutput).toBe("pending_local=false\n");
    expect(after.summary).toBe("");

    const again = migrate(db);
    expect(again.code, again.output).toBe(0);
    expect(again.output).toMatch(/^migrate: 0 applied, /);
  });

  it("status refuses a role without the read-only defaults (the owner URL)", async () => {
    const db = await scratchDatabase();
    const result = run("status", ["local"], ownerUrl(db));
    expect(result.code).toBe(1);
    expect(result.output).toContain("role timeouts not applied");
    expect(result.githubOutput).toBe("");
  });

  it("a Prisma-built database is refused until baseline.ts recorded the baseline", async () => {
    const db = await scratchDatabase();
    await admin("CREATE TABLE public._prisma_migrations (id text)", db);
    for (const result of [status(db), migrate(db)]) {
      expect(result.code).toBe(1);
      expect(result.output).toContain("built by Prisma but not baselined");
    }
    expect(
      (
        await admin(
          "SELECT to_regclass('drizzle.__drizzle_migrations') AS t",
          db,
        )
      ).rows[0],
    ).toEqual({ t: null });
  });
});

describe("self-host (bun db:deploy)", () => {
  it("applies from zero with the URL's own settings, then nothing", async () => {
    const db = await scratchDatabase();
    // query parameters are the self-hoster's (us/eu/local refuse them)
    const url = `${ownerUrl(db)}?sslmode=disable&application_name=self-host`;
    const applied = run("migrate", ["self-host"], url);
    expect(applied.code, applied.output).toBe(0);
    expect(applied.output).toBe(
      `migrate: ${folders.length} applied, ${folders.length} recorded (${folders.join(", ")})`,
    );
    const again = run("migrate", ["self-host"], url);
    expect(again.code, again.output).toBe(0);
    expect(again.output).toMatch(/^migrate: 0 applied, /);
    expect(await recordedNames(db)).toEqual(folders);
  });

  it("a Prisma-built database is refused until baseline.ts self-host", async () => {
    const db = await scratchDatabase();
    await admin("CREATE TABLE public._prisma_migrations (id text)", db);
    const result = run("migrate", ["self-host"], ownerUrl(db));
    expect(result.code).toBe(1);
    expect(result.output).toContain(
      "built by Prisma but not baselined: run scripts/baseline.ts self-host first",
    );
  });

  it("status.ts has no self-host target", () => {
    const result = run("status", ["self-host"], roleUrl("postgres"));
    expect(result.code).toBe(1);
    expect(result.output).toContain("usage: <us|eu|local>");
  });
});

describe("migration timeouts", () => {
  it.each([
    ["no SET at all", 'ALTER TABLE "namespace" ADD COLUMN "untimed" text;'],
    [
      "statement_timeout 0",
      "SET lock_timeout = '5s';\nSET statement_timeout = 0;\n" +
        'ALTER TABLE "namespace" ADD COLUMN "untimed" text;',
    ],
  ])("%s: status and migrate fail, nothing runs", async (_label, sql) => {
    const db = await scratchDatabase();
    expect(migrate(db).code).toBe(0);
    await grantHistory(db);
    const dir = migrationsWith({ "29990101000000_untimed": sql });

    const checked = status(db, "--dir", dir);
    expect(checked.code).toBe(1);
    expect(checked.output).toContain(
      "migrations must start with SET lock_timeout and SET statement_timeout",
    );
    expect(checked.output).toContain("29990101000000_untimed");
    expect(checked.githubOutput).toBe("");

    const applied = migrate(db, "--dir", dir);
    expect(applied.code).toBe(1);
    expect(applied.output).toContain("29990101000000_untimed");
    expect(await hasColumn(db, "untimed")).toBe(false);
    expect(await recordedNames(db)).toEqual(folders);
  });

  it("with its own timeouts: pending, applied; history problems afterwards are refused", async () => {
    const db = await scratchDatabase();
    expect(migrate(db).code).toBe(0);
    await grantHistory(db);
    const later = "29990101000000_timed";
    const sql = `${TIMEOUTS}ALTER TABLE "namespace" ADD COLUMN "timed" text;`;
    const dir = migrationsWith({ [later]: sql });

    const pending = status(db, "--dir", dir);
    expect(pending.code, pending.output).toBe(0);
    expect(pending.output).toContain(
      `local: 1 pending migration(s):\n  ${later}`,
    );
    expect(pending.githubOutput).toBe("pending_local=true\n");

    const applied = migrate(db, "--dir", dir);
    expect(applied.code, applied.output).toBe(0);
    expect(applied.output).toMatch(/^migrate: 1 applied, /);
    expect(await hasColumn(db, "timed")).toBe(true);
    expect(status(db, "--dir", dir).githubOutput).toBe("pending_local=false\n");

    // the repo lost a folder the database has
    const missing = status(db);
    expect(missing.code).toBe(1);
    expect(missing.output).toContain(`recorded but not in drizzle/: ${later}`);
    expect(migrate(db).code).toBe(1);

    // an applied migration was edited
    const edited = migrationsWith({ [later]: `${sql}\n-- edited` });
    const changed = status(db, "--dir", edited);
    expect(changed.code).toBe(1);
    expect(changed.output).toContain(`changed after it was recorded: ${later}`);
    expect(migrate(db, "--dir", edited).code).toBe(1);
  });
});

describe("late-merged migrations", () => {
  it("an older-timestamped folder merged after a newer one is pending, then applied", async () => {
    const db = await scratchDatabase();
    expect(migrate(db).code).toBe(0);
    await grantHistory(db);
    const newer = "29990101000000_newer";
    const newerSql = `${TIMEOUTS}ALTER TABLE "namespace" ADD COLUMN "newer" text;`;
    expect(
      migrate(db, "--dir", migrationsWith({ [newer]: newerSql })).code,
    ).toBe(0);

    // a branch with an earlier timestamp merges after `newer` was applied
    const older = "29980101000000_older";
    const dir = migrationsWith({
      [newer]: newerSql,
      [older]: `${TIMEOUTS}ALTER TABLE "namespace" ADD COLUMN "older" text;`,
    });

    const pending = status(db, "--dir", dir);
    expect(pending.code, pending.output).toBe(0);
    expect(pending.output).toContain(
      `local: 1 pending migration(s):\n  ${older}`,
    );
    expect(pending.githubOutput).toBe("pending_local=true\n");

    const applied = migrate(db, "--dir", dir);
    expect(applied.code, applied.output).toBe(0);
    expect(applied.output).toMatch(/^migrate: 1 applied, /);
    expect(await hasColumn(db, "older")).toBe(true);
    expect(await recordedNames(db)).toEqual([...folders, newer, older]);

    const after = status(db, "--dir", dir);
    expect(after.code, after.output).toBe(0);
    expect(after.githubOutput).toBe("pending_local=false\n");
  });
});

describe("L4-11 on production: FK indexes made by hand first, drop step 1", () => {
  const FK_INDEXES = [
    ["invitation", "invitation_inviterId_idx", "inviterId"],
    [
      "OrganizationApiKey",
      "OrganizationApiKey_organizationId_idx",
      "organizationId",
    ],
  ] as const;

  /** A database as production is before this migration: the baseline only. */
  const productionBefore = async () => {
    const db = await scratchDatabase();
    const applied = migrate(db, "--dir", baselineOnly());
    expect(applied.code, applied.output).toBe(0);
    return db;
  };

  const indexes = async (database: string) =>
    (
      await admin<{ name: string; oid: number; valid: boolean }>(
        `SELECT c.relname AS name, c.oid::int AS oid, i.indisvalid AS valid
           FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
          WHERE c.relname IN (${FK_INDEXES.map(([, name]) => `'${name}'`).join(", ")})
          ORDER BY c.relname`,
        database,
      )
    ).rows;

  it("the migration finds them, builds nothing and is recorded", async () => {
    const db = await productionBefore();
    // the lead's statements, one per autocommit connection
    for (const [table, name, column] of FK_INDEXES) {
      await admin(
        `CREATE INDEX CONCURRENTLY IF NOT EXISTS "${name}" ON public."${table}" ("${column}")`,
        db,
      );
    }
    const before = await indexes(db);
    expect(before.map(({ valid }) => valid)).toEqual([true, true]);

    // L4-11 ships alone; drop step 2 follows at least 7 days later
    const throughL411 = folders.slice(0, folders.indexOf(dropStep1) + 1);
    const applied = migrate(db, "--dir", migrationsThrough(dropStep1));
    expect(applied.code, applied.output).toBe(0);
    expect(applied.output).toMatch(
      new RegExp(`^migrate: ${throughL411.length - 1} applied, `),
    );
    // same index objects: IF NOT EXISTS skipped both
    expect(await indexes(db)).toEqual(before);
    expect(await recordedNames(db)).toEqual(throughL411);

    // drop step 1 runs nothing: what older deployments select stays (L4-12)
    expect(await hasColumn(db, "keywordEnabled")).toBe(true);
    const { rows } = await admin<{ table: string | null }>(
      "SELECT to_regclass('public.connection')::text AS table",
      db,
    );
    expect(rows).toEqual([{ table: "connection" }]);
  });

  it("an invalid index left by a failed CONCURRENTLY build fails it; nothing is recorded", async () => {
    const db = await productionBefore();
    await admin(
      `INSERT INTO "user" (id, name, email, "updatedAt") VALUES ('u1', 'U', 'u@example.test', now());
       INSERT INTO organization (id, name, slug) VALUES ('o1', 'O', 'o');
       INSERT INTO invitation (id, "organizationId", email, "expiresAt", "inviterId")
       VALUES ('i1', 'o1', 'a@example.test', now(), 'u1'),
              ('i2', 'o1', 'b@example.test', now(), 'u1');`,
      db,
    );
    // fails on the duplicate inviterId and leaves an invalid index behind
    await expect(
      admin(
        `CREATE UNIQUE INDEX CONCURRENTLY "invitation_inviterId_idx" ON public.invitation ("inviterId")`,
        db,
      ),
    ).rejects.toThrow();
    expect(await indexes(db)).toEqual([
      expect.objectContaining({
        name: "invitation_inviterId_idx",
        valid: false,
      }),
    ]);

    const failed = migrate(db);
    expect(failed.code).toBe(1);
    expect(failed.output).toContain("code P0001");
    expect(await recordedNames(db)).toEqual([baseline]);
    expect(await indexes(db)).toHaveLength(1);

    // the fix from the migration's message, then it applies
    await admin(
      `DROP INDEX CONCURRENTLY public."invitation_inviterId_idx"`,
      db,
    );
    const applied = migrate(db);
    expect(applied.code, applied.output).toBe(0);
    expect((await indexes(db)).map(({ valid }) => valid)).toEqual([true, true]);
  });
});

describe("L4-12 on production: drop step 2", () => {
  const throughL411 = folders.slice(0, folders.indexOf(dropStep1) + 1);

  /** A database as production is while L4-11 is live: up to drop step 1. */
  const productionAfterL411 = async () => {
    const db = await scratchDatabase();
    const applied = migrate(db, "--dir", migrationsThrough(dropStep1));
    expect(applied.code, applied.output).toBe(0);
    return db;
  };

  const dropped = async (database: string) => {
    const { rows } = await admin<{
      table: string | null;
      status: string | null;
      type: string | null;
    }>(
      `SELECT to_regclass('public.connection')::text AS table,
              to_regtype('public."ConnectionStatus"')::text AS status,
              to_regtype('public."ConnectionType"')::text AS type`,
      database,
    );
    return {
      ...rows[0],
      keywordEnabled: await hasColumn(database, "keywordEnabled"),
    };
  };

  const STILL_THERE = {
    table: "connection",
    status: '"ConnectionStatus"',
    type: '"ConnectionType"',
    keywordEnabled: true,
  };
  const GONE = { table: null, status: null, type: null, keywordEnabled: false };

  it("drops the table, the column and both enums; the rest of namespace stays", async () => {
    const db = await productionAfterL411();
    await admin(
      `INSERT INTO organization (id, name, slug) VALUES ('o1', 'O', 'o');
       INSERT INTO namespace (id, name, slug, "organizationId", "keywordEnabled", "updatedAt")
       VALUES ('n1', 'N', 'n', 'o1', true, now());
       INSERT INTO connection (id, name, type, "namespaceId", "updatedAt")
       VALUES ('c1', 'C', 'NOTION', 'n1', now());`,
      db,
    );
    expect(await dropped(db)).toEqual(STILL_THERE);

    await grantHistory(db);
    const pending = status(db);
    expect(pending.code, pending.output).toBe(0);
    expect(pending.output).toContain(
      `local: 1 pending migration(s):\n  ${dropStep2}`,
    );

    const applied = migrate(db);
    expect(applied.code, applied.output).toBe(0);
    expect(applied.output).toMatch(/^migrate: 1 applied, /);
    expect(await recordedNames(db)).toEqual(folders);
    expect(await dropped(db)).toEqual(GONE);
    const { rows } = await admin(
      `SELECT id, slug, "organizationId" FROM namespace`,
      db,
    );
    expect(rows).toEqual([{ id: "n1", slug: "n", organizationId: "o1" }]);
  });

  it("IF EXISTS: a database that no longer has them records it", async () => {
    const db = await productionAfterL411();
    await admin(
      `DROP TABLE connection;
       ALTER TABLE namespace DROP COLUMN "keywordEnabled";
       DROP TYPE "ConnectionStatus";
       DROP TYPE "ConnectionType";`,
      db,
    );
    const applied = migrate(db);
    expect(applied.code, applied.output).toBe(0);
    expect(applied.output).toMatch(/^migrate: 1 applied, /);
    expect(await recordedNames(db)).toEqual(folders);
    expect(await dropped(db)).toEqual(GONE);
  });

  it.each([
    [
      "the column",
      `CREATE VIEW namespace_keywords AS SELECT id, "keywordEnabled" FROM namespace`,
    ],
    ["the table", "CREATE VIEW connections AS SELECT id FROM connection"],
    ["an enum", `CREATE TABLE connection_audit (status "ConnectionStatus")`],
  ])(
    "no CASCADE: an object that depends on %s fails it; nothing changes",
    async (_, dependent) => {
      const db = await productionAfterL411();
      await admin(dependent, db);
      const failed = migrate(db);
      expect(failed.code).toBe(1);
      // dependent_objects_still_exist
      expect(failed.output).toContain("code 2BP01");
      expect(await recordedNames(db)).toEqual(throughL411);
      // one transaction: the table dropped before the column is back too
      expect(await dropped(db)).toEqual(STILL_THERE);
    },
  );

  it("waits at most its lock_timeout behind a transaction on namespace", async () => {
    const db = await productionAfterL411();
    const reader = new pg.Client({ connectionString: ownerUrl(db) });
    await reader.connect();
    try {
      // a long read: ACCESS SHARE on namespace until it ends
      await reader.query("BEGIN");
      await reader.query("SELECT count(*) FROM namespace");
      const startedAt = Date.now();
      const failed = migrate(db);
      expect(failed.code).toBe(1);
      // lock_not_available after the migration's lock_timeout (5s)
      expect(failed.output).toContain("code 55P03");
      expect(Date.now() - startedAt).toBeLessThan(9_000);
      await reader.query("ROLLBACK");
    } finally {
      await reader.end();
    }
    expect(await recordedNames(db)).toEqual(throughL411);
    expect(await dropped(db)).toEqual(STILL_THERE);

    const applied = migrate(db);
    expect(applied.code, applied.output).toBe(0);
    expect(await dropped(db)).toEqual(GONE);
  });
});

describe("connection rules (TLS-negative)", () => {
  it.each<[string, "status" | "migrate", string[], string, string]>([
    [
      "eu, harness URL",
      "status",
      ["eu"],
      ownerUrl("postgres"),
      "eu: DATABASE_URL_RO does not point to an EU region host",
    ],
    [
      "eu, TLS off through query parameters",
      "migrate",
      ["eu"],
      `${EU_SUPABASE}?sslmode=disable`,
      "DIRECT_URL must not have query parameters",
    ],
    [
      "eu, host overridden through query parameters",
      "migrate",
      ["eu"],
      databaseUrl(config, "postgres", { euHostname: true }),
      "DIRECT_URL must not have query parameters",
    ],
    [
      "eu, transaction pooler",
      "status",
      ["eu"],
      EU_SUPABASE.replace(":5432/", ":6543/"),
      "transaction pooler (6543)",
    ],
    [
      "us, harness URL (no CA)",
      "migrate",
      ["us"],
      ownerUrl("postgres"),
      "us: no CA for this host in src/ssl.ts",
    ],
    [
      "us, EU host",
      "status",
      ["us"],
      EU_SUPABASE,
      "us: DATABASE_URL_RO points to an EU region host",
    ],
    [
      "no target",
      "migrate",
      [],
      ownerUrl("postgres"),
      "usage: <us|eu|local|self-host>",
    ],
    ["no target", "status", [], roleUrl("postgres"), "usage: <us|eu|local>"],
  ])("%s: refused before connecting", (_label, script, args, url, message) => {
    const result = run(script, args, url);
    expect(result.code).toBe(1);
    expect(result.output).toContain(message);
    expect(result.githubOutput).toBe("");
    // public logs: never the host or credentials
    expect(result.output).not.toContain(config.pgPassword);
    expect(result.output).not.toContain("supabase.com");
  });

  it("the us/eu TLS config refuses a server without TLS", async () => {
    const { ssl } = clientConfig("eu", EU_SUPABASE);
    const client = new pg.Client({
      connectionString: ownerUrl("postgres"),
      ssl,
    });
    await expect(client.connect()).rejects.toThrow(
      /does not support SSL connections/,
    );
    await client.end().catch(() => undefined);
  });

  it("a plain connection fails the us/eu TLS check", async () => {
    const client = new pg.Client({ connectionString: ownerUrl("postgres") });
    await client.connect();
    try {
      for (const target of ["us", "eu"] as const) {
        expect(() => assertTls(target, client)).toThrow(
          `${target}: connection is not using verified TLS`,
        );
      }
    } finally {
      await client.end();
    }
  });
});

describe("fingerprint.ts (the L4-02 gate runner)", () => {
  it("runs fingerprint.sql as the read-only role, full output to --out only", async () => {
    const db = await scratchDatabase();
    // production at L4-02: the baseline, nothing later
    expect(migrate(db, "--dir", baselineOnly()).code).toBe(0);
    await grantHistory(db);
    const dir = mkdtempSync(join(tmpdir(), "migpath-fp-"));
    tempDirs.push(dir);
    const out = join(dir, "fp.txt");
    const result = spawnSync(
      "bun",
      ["scripts/fingerprint.ts", "local", "--out", out],
      {
        cwd: DB_DIR,
        env: {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          PSQL: process.env.PSQL,
          CI: "true",
          DATABASE_URL_RO: roleUrl(db),
        },
        encoding: "utf8",
      },
    );
    const output = `${result.stdout}${result.stderr}`;
    expect(result.status, output).toBe(0);
    // a Drizzle-built database: the baseline's schema, no Prisma history
    expect(output).toMatch(/FP\|schema\|(\w+)\|expected=\1\|MATCH/);
    expect(output).toContain("GATE|prisma_history|FAIL");
    expect(output).toContain("GATE|drizzle_not_baselined|FAIL|rows=");
    expect(output).toContain("baseline gate: FAIL");
    expect(output).not.toContain("COLUMN|");
    expect(readFileSync(out, "utf8")).toContain(`DRIZZLE|row|${baseline}|`);
  });

  it("refuses a URL outside the target's rules", () => {
    const result = spawnSync("bun", ["scripts/fingerprint.ts", "eu"], {
      cwd: DB_DIR,
      env: {
        PATH: process.env.PATH,
        CI: "true",
        DATABASE_URL_RO: ownerUrl("postgres"),
      },
      encoding: "utf8",
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "eu: DATABASE_URL_RO does not point to an EU region host",
    );
  });
});

/** fingerprint.ts as the read-only role: its output and the --out file. */
const fingerprint = (database: string) => {
  const dir = mkdtempSync(join(tmpdir(), "migpath-fp-"));
  tempDirs.push(dir);
  const out = join(dir, "fp.txt");
  const result = spawnSync(
    "bun",
    ["scripts/fingerprint.ts", "local", "--out", out],
    {
      cwd: DB_DIR,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        PSQL: process.env.PSQL,
        CI: "true",
        DATABASE_URL_RO: roleUrl(database),
      },
      encoding: "utf8",
    },
  );
  const output = `${result.stdout}${result.stderr}`;
  return { code: result.status, output, file: readFileSync(out, "utf8") };
};

const fpField = (output: string, key: string) =>
  output.match(new RegExp(`FP\\|${key}\\|([^\\n]*)`))?.[1];

/**
 * A database as Prisma left production: the baseline's schema (db:check
 * proves it equals the Prisma-built one), not recorded, plus Prisma's
 * history with every migration in scripts/prisma-history.ts finished.
 */
const prismaShaped = async () => {
  const db = await scratchDatabase();
  const sql = readFileSync(
    join(DRIZZLE_MIGRATIONS_DIR, baseline!, "migration.sql"),
    "utf8",
  );
  for (const statement of sql.split("--> statement-breakpoint")) {
    if (statement.trim()) await admin(statement, db);
  }
  await admin(
    `CREATE TABLE public._prisma_migrations (
       id varchar(36) PRIMARY KEY,
       checksum varchar(64) NOT NULL,
       finished_at timestamptz,
       migration_name varchar(255) NOT NULL,
       logs text,
       rolled_back_at timestamptz,
       started_at timestamptz NOT NULL DEFAULT now(),
       applied_steps_count integer NOT NULL DEFAULT 0
     );
     GRANT SELECT ON public._prisma_migrations TO "${role}";`,
    db,
  );
  const names = [...PRISMA_MIGRATION_NAMES].sort();
  await admin(
    `INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, applied_steps_count)
     VALUES ${names.map((name, i) => `('m${i}', 'c', now(), '${name}', 1)`).join(", ")}`,
    db,
  );
  return { db, names };
};

const appTables = async (database: string) =>
  (
    await admin<{ t: string }>(
      `SELECT quote_ident(relname) AS t FROM pg_class
        WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
          AND relname <> '_prisma_migrations'`,
      database,
    )
  ).rows.map((row) => row.t);

describe("fingerprint.sql + baseline.ts on a production-shaped database", () => {
  it("production shape: RLS on every table, enum labels reordered, a rolled-back attempt applied again: gate PASS, baseline recorded", async () => {
    const { db, names } = await prismaShaped();
    const before = fingerprint(db);
    expect(before.code, before.output).toBe(0);
    expect(before.output).toContain("baseline gate: PASS");
    expect(fpField(before.output, "rls")).toMatch(/^on=0\|off=16$/);

    for (const table of await appTables(db)) {
      await admin(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY`, db);
    }
    // Prisma history: RLS with a SELECT policy for the read-only role
    await admin(
      `ALTER TABLE public._prisma_migrations ENABLE ROW LEVEL SECURITY;
       CREATE POLICY deploy_ro_read ON public._prisma_migrations
         FOR SELECT TO "${role}" USING (true);`,
      db,
    );
    // a production label order (ALTER TYPE can't reorder: rebuild the type)
    await admin(
      `ALTER TYPE "DocumentStatus" RENAME TO "DocumentStatus_old";
       CREATE TYPE "DocumentStatus" AS ENUM ('BACKLOG', 'QUEUED',
         'QUEUED_FOR_RESYNC', 'QUEUED_FOR_DELETE', 'PRE_PROCESSING',
         'PROCESSING', 'DELETING', 'CANCELLING', 'COMPLETED', 'FAILED',
         'CANCELLED');
       ALTER TABLE document ALTER COLUMN status DROP DEFAULT;
       ALTER TABLE document ALTER COLUMN status TYPE "DocumentStatus"
         USING status::text::"DocumentStatus";
       ALTER TABLE document ALTER COLUMN status SET DEFAULT 'BACKLOG'::"DocumentStatus";
       DROP TYPE "DocumentStatus_old";`,
      db,
    );
    await admin(
      `INSERT INTO public._prisma_migrations (id, checksum, migration_name, logs, rolled_back_at)
       VALUES ('rb', 'c', '${names[2]}', 'A migration failed to apply.', now())`,
      db,
    );

    const after = fingerprint(db);
    expect(after.code, after.output).toBe(0);
    expect(after.output).toContain("baseline gate: PASS");
    expect(fpField(after.output, "schema")).toBe(
      fpField(before.output, "schema"),
    );
    expect(fpField(after.output, "enum_order")).not.toBe(
      fpField(before.output, "enum_order"),
    );
    expect(fpField(after.output, "rls")).toMatch(/^on=16\|off=0$/);
    expect(after.file).toContain(`PRISMA|rolled_back_then_applied|${names[2]}`);

    const result = run("baseline", ["local"], ownerUrl(db));
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain(`baseline: recorded ${baseline}`);
    expect(await recordedNames(db)).toEqual([baseline]);
  });

  it.each<[string, (db: string, names: string[]) => string, RegExp[], boolean]>(
    [
      [
        "a policy on an app table",
        () =>
          `ALTER TABLE namespace ENABLE ROW LEVEL SECURITY;
         CREATE POLICY p ON namespace FOR SELECT USING (true);`,
        [
          /FP\|schema\|\w+\|expected=\w+\|MISMATCH/,
          /GATE\|no_unexpected_objects\|FAIL/,
        ],
        false,
      ],
      [
        "FORCE RLS on an app table",
        () =>
          `ALTER TABLE namespace ENABLE ROW LEVEL SECURITY;
         ALTER TABLE namespace FORCE ROW LEVEL SECURITY;`,
        [/FP\|schema\|\w+\|expected=\w+\|MISMATCH/],
        false,
      ],
      [
        "a rolled-back attempt never applied again",
        (_db, names) =>
          `UPDATE public._prisma_migrations
            SET finished_at = NULL, rolled_back_at = now()
          WHERE migration_name = '${names[2]}'`,
        [/GATE\|prisma_history\|FAIL/],
        true,
      ],
      [
        "an unfinished attempt",
        (_db, names) =>
          `INSERT INTO public._prisma_migrations (id, checksum, migration_name)
         VALUES ('uf', 'c', '${names[2]}')`,
        [/GATE\|prisma_history\|FAIL/],
        true,
      ],
    ],
  )("refuses %s", async (_name, change, expected, baselineRefuses) => {
    const { db, names } = await prismaShaped();
    await admin(change(db, names), db);
    const result = fingerprint(db);
    expect(result.output).toContain("baseline gate: FAIL");
    for (const pattern of expected) expect(result.output).toMatch(pattern);
    if (baselineRefuses) {
      const refused = run("baseline", ["local"], ownerUrl(db));
      expect(refused.code).toBe(1);
      expect(refused.output).toContain("prisma history differs");
      expect(
        (
          await admin(
            "SELECT to_regclass('drizzle.__drizzle_migrations') AS t",
            db,
          )
        ).rows[0],
      ).toEqual({ t: null });
    }
  });
});

describe("migrate lock", () => {
  it("a second run fails while another holds the migration lock", async () => {
    const db = await scratchDatabase();
    const holder = new pg.Client({ connectionString: ownerUrl(db) });
    await holder.connect();
    try {
      await holder.query("SELECT pg_advisory_lock(7018690069354734964)");
      const result = migrate(db);
      expect(result.code).toBe(1);
      expect(result.output).toContain(
        "another migrate run holds the migration lock",
      );
    } finally {
      await holder.end();
    }
    expect(migrate(db).code).toBe(0);
  });
});
