import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

import type { HarnessConfig } from "./config";
import { getHarnessConfig, getWorkerId, repoRoot } from "./config";

const DB_PACKAGE_DIR = join(repoRoot, "packages/db");
const MIGRATIONS_DIR = join(DB_PACKAGE_DIR, "drizzle");

export const databaseUrl = (
  config: HarnessConfig,
  database: string,
  { euHostname = false }: { euHostname?: boolean } = {},
) => {
  const auth = `${encodeURIComponent(config.pgUser)}:${encodeURIComponent(config.pgPassword)}`;
  if (!euHostname) {
    return `postgresql://${auth}@${config.pgHost}:${config.pgPort}/${database}`;
  }
  // pg applies the `host` query parameter over the URL hostname
  return `postgresql://${auth}@db.eu-central-1.agentset.invalid:${config.pgPort}/${database}?host=${config.pgHost}`;
};

export const workerDatabaseName = (
  config: HarnessConfig = getHarnessConfig(),
  workerId = getWorkerId(),
) => `agentset_test_${config.slot}_w${workerId}`;

const quoteIdent = (name: string) => `"${name.replaceAll('"', '""')}"`;

const withAdminClient = async <T>(
  config: HarnessConfig,
  fn: (client: pg.Client) => Promise<T>,
) => {
  const client = new pg.Client({
    connectionString: databaseUrl(config, "postgres"),
  });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
};

/** Stable hash of the migration history; the template is rebuilt when it changes. */
export const migrationsHash = () => {
  const hash = createHash("sha256");
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) walk(path);
      else
        hash
          .update(`${path.slice(MIGRATIONS_DIR.length)}\0`)
          .update(readFileSync(path));
    }
  };
  walk(MIGRATIONS_DIR);
  return hash.digest("hex").slice(0, 16);
};

/**
 * Applies the schema to an empty database with the Drizzle migrator
 * (packages/db/scripts/migrate.ts). `bun run db:check` (G-db) proves the
 * result has the same catalog fingerprint as `prisma migrate deploy`.
 */
export const migrateDatabase = (url: string) => {
  const result = spawnSync("bun", ["scripts/migrate.ts", "local"], {
    cwd: DB_PACKAGE_DIR,
    env: { ...process.env, DIRECT_URL: url, DATABASE_URL: url },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(
      `drizzle migrate failed:\n${result.stdout}\n${result.stderr}`,
    );
  }
};

/**
 * Builds the slot's template database once per migration history (guarded
 * by an advisory lock, so concurrent runs in one slot wait for each other).
 */
export const ensureTemplateDatabase = async (
  config: HarnessConfig = getHarnessConfig(),
) => {
  const hash = migrationsHash();
  await withAdminClient(config, async (client) => {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [
      config.templateDb,
    ]);
    try {
      const { rows } = await client.query<{ comment: string | null }>(
        `SELECT shobj_description(oid, 'pg_database') AS comment
           FROM pg_database WHERE datname = $1`,
        [config.templateDb],
      );
      if (rows[0]?.comment === `migrations:${hash}`) return;

      await client.query(
        `DROP DATABASE IF EXISTS ${quoteIdent(config.templateDb)} WITH (FORCE)`,
      );
      await client.query(`CREATE DATABASE ${quoteIdent(config.templateDb)}`);
      migrateDatabase(databaseUrl(config, config.templateDb));
      await client.query(
        `COMMENT ON DATABASE ${quoteIdent(config.templateDb)} IS 'migrations:${hash}'`,
      );
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtext($1))", [
        config.templateDb,
      ]);
    }
  });
};

/** Recreates this worker's database from the template. */
export const createWorkerDatabase = async (
  config: HarnessConfig = getHarnessConfig(),
  workerId = getWorkerId(),
) => {
  const name = workerDatabaseName(config, workerId);
  await withAdminClient(config, async (client) => {
    await client.query(
      `DROP DATABASE IF EXISTS ${quoteIdent(name)} WITH (FORCE)`,
    );
    await client.query(
      `CREATE DATABASE ${quoteIdent(name)} TEMPLATE ${quoteIdent(config.templateDb)}`,
    );
  });
  return databaseUrl(config, name);
};

let pool: pg.Pool | undefined;

/** pg pool on this worker's database, for seeding and assertions. */
export const getTestPool = () => {
  pool ??= new pg.Pool({
    connectionString: databaseUrl(getHarnessConfig(), workerDatabaseName()),
    max: 4,
  });
  return pool;
};

export const closeTestPool = async () => {
  const current = pool;
  pool = undefined;
  await current?.end();
};

/** Empties every application table (keeps the migrations table). */
export const truncateAll = async (
  client: pg.Pool | pg.PoolClient = getTestPool(),
) => {
  const { rows } = await client.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
  );
  if (rows.length === 0) return;
  await client.query(
    `TRUNCATE ${rows.map((r) => quoteIdent(r.tablename)).join(", ")} RESTART IDENTITY CASCADE`,
  );
};
