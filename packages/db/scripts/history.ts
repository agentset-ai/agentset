/**
 * Drizzle migration history: the folders in drizzle/ against the rows of
 * drizzle.__drizzle_migrations. Shared by status.ts (deploy.yml
 * migrate-status, read-only role) and migrate.ts (migrate-apply), so both
 * jobs see the same pending list and refuse the same problems.
 *
 * drizzle-orm's migrator applies every local folder whose name has no row
 * and checks nothing else. On top of that:
 *   - a row without a local folder, a row recorded twice, or a row whose
 *     hash differs from its migration.sql (edited after it ran) is a
 *     problem: the database and the repo disagree;
 *   - the baseline (the first folder, `<ts>_baseline`) never runs on us/eu:
 *     production records it with baseline.ts (L4-02), so a pending
 *     baseline there means "not baselined". Locally and on a self-hosted
 *     database it runs on empty databases only: a Prisma-built one must be
 *     baselined first;
 *   - a history table that row level security hides from this role is an
 *     error, never "nothing recorded";
 *   - every pending migration except the baseline must start with
 *     `SET lock_timeout` and `SET statement_timeout` (non-zero): the
 *     Supabase pooler drops startup options, so a migration brings its own;
 *   - a migration may declare `-- requires: <folder> applied at least <n>
 *     days ago` (drop step 2 of a two-step drop names its step 1). On us/eu
 *     it stays pending, as a problem, until that folder's row is at least
 *     that old; every target refuses a requires line it can't read or that
 *     names no earlier folder.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type pg from "pg";

import type { Target } from "./guard";
import { DRIZZLE_MIGRATIONS_DIR, ScriptError } from "./utils";

const FOLDER_NAME = /^\d{14}_\w+$/;

export interface LocalMigration {
  name: string;
  sql: string;
  /** sha256 of migration.sql, as drizzle-orm's migrator records it */
  hash: string;
}

/**
 * Every folder the migrator would read (any entry with a migration.sql),
 * sorted by name. A folder not named `<14-digit timestamp>_<name>` is
 * refused: the migrator would apply it, ordered by name.
 */
export const readLocal = (dir = DRIZZLE_MIGRATIONS_DIR): LocalMigration[] => {
  const names = readdirSync(dir)
    .filter((entry) => existsSync(join(dir, entry, "migration.sql")))
    .sort();
  const unexpected = names.filter((name) => !FOLDER_NAME.test(name));
  if (unexpected.length) {
    throw new ScriptError(
      `unexpected migration folders (want <14-digit timestamp>_<name>): ${unexpected.join(", ")}`,
    );
  }
  return names.map((name) => {
    const sql = readFileSync(join(dir, name, "migration.sql"), "utf8");
    return { name, sql, hash: createHash("sha256").update(sql).digest("hex") };
  });
};

export interface RecordedRow {
  id: number;
  hash: string;
  name: string | null;
  /** when it was recorded; NULL for rows older than the applied_at column */
  appliedAt: Date | null;
}

export interface Recorded {
  rows: RecordedRow[];
  /** public._prisma_migrations exists: the schema was built by Prisma */
  prismaBuilt: boolean;
}

// Catalog reads only: to_regclass('drizzle.…') fails without USAGE on the
// schema, so the history table is looked up through pg_class.
const STATE_SQL = `
SELECT n.oid IS NOT NULL AS "schema",
       coalesce(has_schema_privilege(n.oid, 'USAGE'), false) AS "usage",
       c.oid IS NOT NULL AS "table",
       coalesce(has_table_privilege(c.oid, 'SELECT'), false) AS "select",
       coalesce(row_security_active(c.oid), false) AS "rls",
       to_regclass('public._prisma_migrations') IS NOT NULL AS "prisma"
  FROM (SELECT) AS one
  LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = 'drizzle'
  LEFT JOIN pg_catalog.pg_class c
         ON c.relnamespace = n.oid AND c.relname = '__drizzle_migrations'`;

/** The recorded history; a ScriptError when this role may not read it. */
export const readRecorded = async (
  client: Pick<pg.Client, "query">,
): Promise<Recorded> => {
  const { rows } = await client.query<{
    schema: boolean;
    usage: boolean;
    table: boolean;
    select: boolean;
    rls: boolean;
    prisma: boolean;
  }>(STATE_SQL);
  const state = rows[0];
  if (!state) throw new ScriptError("catalog query returned no row");
  if (state.schema && !state.usage) {
    throw new ScriptError(
      "this role has no USAGE on schema drizzle (grants: docs/ops/migrations.md#read-only-role)",
    );
  }
  if (state.table && !state.select) {
    throw new ScriptError(
      "this role cannot SELECT drizzle.__drizzle_migrations (grants: docs/ops/migrations.md#read-only-role)",
    );
  }
  const recorded = state.table
    ? await client.query<RecordedRow>(
        `SELECT id, hash, name, applied_at AS "appliedAt"
           FROM drizzle.__drizzle_migrations ORDER BY id`,
      )
    : { rows: [] };
  // RLS without a policy for this role hides every row: never read that as
  // "nothing recorded"
  if (state.rls && recorded.rows.length === 0) {
    throw new ScriptError(
      "row level security is on for drizzle.__drizzle_migrations and shows this role no rows (policy: docs/ops/migrations.md#read-only-role)",
    );
  }
  return { rows: recorded.rows, prismaBuilt: state.prisma };
};

export interface Plan {
  /** local folders without a row, in name order */
  pending: string[];
  /** reasons to stop before anything runs; folder names only */
  problems: string[];
}

const isBaseline = (local: LocalMigration[], name: string) =>
  local[0]?.name === name && name.endsWith("_baseline");

const REQUIRES_LINE = /^--\s*requires:.*$/gim;
const REQUIRES =
  /^--\s*requires:\s*(\d{14}_\w+)\s+applied at least\s+(\d+)\s+days? ago\s*$/i;

export interface Requirement {
  folder: string;
  days: number;
}

/**
 * The `-- requires: <folder> applied at least <n> days ago` lines of a
 * migration; null when one of its requires lines doesn't read that way.
 */
export const requirementsOf = (sql: string): Requirement[] | null => {
  const requirements: Requirement[] = [];
  for (const [line] of sql.matchAll(REQUIRES_LINE)) {
    const match = REQUIRES.exec(line);
    if (!match?.[1] || !match[2]) return null;
    requirements.push({ folder: match[1], days: Number(match[2]) });
  }
  return requirements;
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Problems with the requires lines of pending migrations (see the header). */
const requirementProblems = (
  local: LocalMigration[],
  pending: string[],
  appliedAt: Map<string, Date | null>,
  target: Target,
  now: Date,
) => {
  const problems: string[] = [];
  for (const { name, sql } of local) {
    if (!pending.includes(name)) continue;
    const requirements = requirementsOf(sql);
    if (!requirements) {
      problems.push(
        `${name}: unreadable requires line (want: -- requires: <folder> applied at least <n> days ago)`,
      );
      continue;
    }
    for (const { folder, days } of requirements) {
      if (folder >= name || !local.some((m) => m.name === folder)) {
        problems.push(
          `${name}: requires ${folder}, no earlier folder of drizzle/`,
        );
        continue;
      }
      if (target !== "us" && target !== "eu") continue;
      const wait = `${name} waits until ${folder} has been applied for ${days} days`;
      if (!appliedAt.has(folder)) {
        problems.push(
          `${wait}: it is not applied yet (docs/ops/migrations.md#rules)`,
        );
        continue;
      }
      const at = appliedAt.get(folder);
      if (!at) {
        problems.push(`${wait}: its applied_at is unknown`);
      } else if (now.getTime() - at.getTime() < days * DAY_MS) {
        const ready = new Date(at.getTime() + days * DAY_MS);
        problems.push(
          `${wait}: applied ${at.toISOString().slice(0, 10)}, not before ${ready.toISOString()}`,
        );
      }
    }
  }
  return problems;
};

export const planMigrations = (
  local: LocalMigration[],
  recorded: Recorded,
  target: Target,
  now = new Date(),
): Plan => {
  const problems: string[] = [];
  const baseline = local[0];
  if (!baseline || !isBaseline(local, baseline.name)) {
    problems.push("the first drizzle/ folder must be <ts>_baseline");
  }

  const byName = new Map(local.map((migration) => [migration.name, migration]));
  const seen = new Set<string>();
  const appliedAt = new Map<string, Date | null>();
  for (const row of recorded.rows) {
    if (row.name === null) {
      problems.push(`recorded row ${row.id} has no name`);
      continue;
    }
    if (seen.has(row.name)) problems.push(`recorded twice: ${row.name}`);
    seen.add(row.name);
    appliedAt.set(row.name, row.appliedAt);
    const file = byName.get(row.name);
    if (!file) problems.push(`recorded but not in drizzle/: ${row.name}`);
    else if (file.hash !== row.hash) {
      problems.push(`changed after it was recorded: ${row.name}`);
    }
  }

  const pending = local
    .filter((migration) => !seen.has(migration.name))
    .map((migration) => migration.name);

  if (baseline && pending.includes(baseline.name)) {
    if (target === "us" || target === "eu") {
      problems.push(
        `not baselined: ${baseline.name} is not recorded; it never runs here, baseline.ts records it (docs/ops/migrations.md#baseline)`,
      );
    } else if (recorded.prismaBuilt) {
      problems.push(
        `built by Prisma but not baselined: run scripts/baseline.ts ${target} first (docs/ops/drizzle.md)`,
      );
    }
  }
  problems.push(...requirementProblems(local, pending, appliedAt, target, now));

  return { pending, problems };
};

const TIMEOUTS = ["lock_timeout", "statement_timeout"] as const;

/**
 * Leading `SET [SESSION | LOCAL] <name> {= | TO} <value>` statements of a
 * migration (comments, statement-breakpoint markers and blank lines
 * skipped), name → value as written. Stops at the first other statement.
 */
export const leadingSettings = (sql: string) => {
  const settings = new Map<string, string>();
  const body = sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
  for (const statement of body.split(";")) {
    if (!statement.trim()) continue;
    const match =
      /^\s*SET\s+(?:(?:SESSION|LOCAL)\s+)?(\w+)(?:\s*=\s*|\s+TO\s+)(.*?)\s*$/is.exec(
        statement,
      );
    if (!match?.[1]) break;
    settings.set(match[1].toLowerCase(), match[2] ?? "");
  }
  return settings;
};

// 0 (any unit) and DEFAULT turn the timeout off for owner roles
const DISABLED = /^(?:'?\s*0+(?:\.0*)?\s*(?:us|ms|s|min|h|d)?\s*'?|default)$/i;

/** Pending migrations (baseline excepted) that don't set both timeouts. */
export const missingTimeouts = (local: LocalMigration[], pending: string[]) =>
  local
    .filter(({ name, sql }) => {
      if (!pending.includes(name) || isBaseline(local, name)) return false;
      const settings = leadingSettings(sql);
      return TIMEOUTS.some((setting) => {
        const value = settings.get(setting);
        return value === undefined || DISABLED.test(value);
      });
    })
    .map(({ name }) => name);

/**
 * `--dir <path>`: another migrations folder, for local runs only (tests).
 * Any other argument after the target is refused.
 */
export const migrationsDir = (target: Target, args: string[]) => {
  if (args.length === 0) return DRIZZLE_MIGRATIONS_DIR;
  const [flag, value, ...rest] = args;
  if (flag !== "--dir" || !value || rest.length) {
    throw new ScriptError(`unexpected arguments: ${args.join(" ")}`);
  }
  if (target !== "local") {
    throw new ScriptError("--dir is for local runs only");
  }
  return value;
};
