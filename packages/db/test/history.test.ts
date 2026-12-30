import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { LocalMigration, Recorded } from "../scripts/history";
import {
  leadingSettings,
  migrationsDir,
  missingTimeouts,
  planMigrations,
  readLocal,
  readRecorded,
  requirementsOf,
} from "../scripts/history";
import { DRIZZLE_MIGRATIONS_DIR } from "../scripts/utils";

const TIMED = "SET lock_timeout = '10s';\nSET statement_timeout = '15min';\n";

const migration = (name: string, sql = TIMED): LocalMigration => ({
  name,
  sql,
  hash: createHash("sha256").update(sql).digest("hex"),
});

const BASELINE = migration("20261219232249_baseline", "CREATE TABLE x ();");
const LATER = migration(
  "20270101000000_add_y",
  `${TIMED}--> statement-breakpoint\nALTER TABLE x ADD COLUMN y text;`,
);
const LOCAL = [BASELINE, LATER];

const recorded = (
  rows: { name: string | null; hash?: string; appliedAt?: Date | null }[],
  prismaBuilt = false,
  local = LOCAL,
): Recorded => ({
  rows: rows.map((row, index) => ({
    id: index + 1,
    name: row.name,
    hash: row.hash ?? local.find((m) => m.name === row.name)?.hash ?? "unknown",
    appliedAt: row.appliedAt === undefined ? new Date(0) : row.appliedAt,
  })),
  prismaBuilt,
});

describe("leadingSettings", () => {
  it("reads leading SETs through comments and statement breakpoints", () => {
    const sql = [
      "-- why: the table is hot",
      "/* block",
      "   comment */",
      "SET lock_timeout = '5s';",
      "set SESSION statement_timeout TO '1min';",
      "SET LOCAL search_path = public;",
      "--> statement-breakpoint",
      "ALTER TABLE x ADD COLUMN y text;",
      "SET work_mem = '1GB';",
    ].join("\n");
    expect(Object.fromEntries(leadingSettings(sql))).toEqual({
      lock_timeout: "'5s'",
      statement_timeout: "'1min'",
      search_path: "public",
    });
  });

  it("stops at the first other statement", () => {
    expect(
      leadingSettings("ALTER TABLE x ADD y int;\nSET lock_timeout = '5s';")
        .size,
    ).toBe(0);
  });

  it("does not take session_replication_role for a SESSION prefix", () => {
    expect([
      ...leadingSettings("SET session_replication_role = replica;").keys(),
    ]).toEqual(["session_replication_role"]);
  });
});

describe("missingTimeouts", () => {
  it("passes a migration that sets both timeouts", () => {
    expect(missingTimeouts(LOCAL, [LATER.name])).toEqual([]);
  });

  it("exempts the baseline: it never runs in production", () => {
    expect(missingTimeouts(LOCAL, [BASELINE.name, LATER.name])).toEqual([]);
  });

  it("checks pending migrations only", () => {
    const untimed = migration("20270101000000_add_y", "ALTER TABLE x;");
    expect(missingTimeouts([BASELINE, untimed], [])).toEqual([]);
  });

  it.each([
    ["no SET", "ALTER TABLE x ADD y int;"],
    ["lock_timeout only", "SET lock_timeout = '5s';\nALTER TABLE x;"],
    [
      "statement_timeout only",
      "SET statement_timeout = '1min';\nALTER TABLE x;",
    ],
    [
      "SET after DDL",
      "ALTER TABLE x;\nSET lock_timeout = '5s';\nSET statement_timeout = '1min';",
    ],
    [
      "lock_timeout 0",
      "SET lock_timeout = 0;\nSET statement_timeout = '1min';",
    ],
    [
      "statement_timeout '0ms'",
      "SET lock_timeout = '5s';\nSET statement_timeout = '0ms';",
    ],
    [
      "DEFAULT",
      "SET lock_timeout TO DEFAULT;\nSET statement_timeout = '1min';",
    ],
    ["a later baseline-named folder", "ALTER TABLE x;"],
  ])("refuses %s", (label, sql) => {
    const name =
      label === "a later baseline-named folder"
        ? "20270101000000_baseline"
        : "20270101000000_add_y";
    expect(missingTimeouts([BASELINE, migration(name, sql)], [name])).toEqual([
      name,
    ]);
  });

  it.each([
    "SET LOCAL lock_timeout = '5s';\nSET LOCAL statement_timeout = '1min';",
    "SET lock_timeout TO 5000;\nSET statement_timeout TO '05s';",
  ])("accepts %j", (sql) => {
    const later = migration("20270101000000_add_y", `${sql}\nALTER TABLE x;`);
    expect(missingTimeouts([BASELINE, later], [later.name])).toEqual([]);
  });
});

describe("planMigrations", () => {
  it("fresh local database: everything pending, baseline included", () => {
    expect(planMigrations(LOCAL, recorded([]), "local")).toEqual({
      pending: [BASELINE.name, LATER.name],
      problems: [],
    });
  });

  it("baselined database: later folders pending", () => {
    for (const target of ["us", "eu", "local"] as const) {
      expect(
        planMigrations(LOCAL, recorded([{ name: BASELINE.name }]), target),
      ).toEqual({ pending: [LATER.name], problems: [] });
    }
  });

  it("up to date: nothing pending", () => {
    expect(
      planMigrations(
        LOCAL,
        recorded([{ name: BASELINE.name }, { name: LATER.name }]),
        "eu",
      ),
    ).toEqual({ pending: [], problems: [] });
  });

  it.each(["us", "eu"] as const)(
    "%s: a pending baseline is 'not baselined', never applied",
    (target) => {
      const plan = planMigrations(LOCAL, recorded([]), target);
      expect(plan.problems).toEqual([
        expect.stringContaining(`not baselined: ${BASELINE.name}`),
      ]);
    },
  );

  it.each(["local", "self-host"] as const)(
    "%s: a Prisma-built database must be baselined first",
    (target) => {
      expect(
        planMigrations(LOCAL, recorded([], true), target).problems,
      ).toEqual([
        expect.stringContaining(
          `built by Prisma but not baselined: run scripts/baseline.ts ${target} first`,
        ),
      ]);
      expect(
        planMigrations(LOCAL, recorded([{ name: BASELINE.name }], true), target)
          .problems,
      ).toEqual([]);
    },
  );

  it.each(["local", "self-host"] as const)(
    "%s: an empty database gets the baseline",
    (target) => {
      expect(planMigrations(LOCAL, recorded([]), target)).toEqual({
        pending: LOCAL.map(({ name }) => name),
        problems: [],
      });
    },
  );

  it("refuses histories that disagree with drizzle/", () => {
    const plan = planMigrations(
      LOCAL,
      recorded([
        { name: BASELINE.name },
        { name: BASELINE.name },
        { name: LATER.name, hash: "edited" },
        { name: "20261231000000_from_another_branch" },
        { name: null },
      ]),
      "us",
    );
    expect(plan.problems).toEqual([
      `recorded twice: ${BASELINE.name}`,
      `changed after it was recorded: ${LATER.name}`,
      "recorded but not in drizzle/: 20261231000000_from_another_branch",
      "recorded row 5 has no name",
    ]);
    expect(plan.pending).toEqual([]);
  });

  it("refuses a drizzle/ whose first folder is not the baseline", () => {
    expect(planMigrations([LATER], recorded([]), "local").problems).toEqual([
      "the first drizzle/ folder must be <ts>_baseline",
    ]);
  });
});

describe("requires lines", () => {
  const STEP1 = migration("20270101000000_drop_y_step1");
  const STEP2 = migration(
    "20270110000000_drop_y",
    `${TIMED}--> statement-breakpoint
-- requires: ${STEP1.name} applied at least 7 days ago
ALTER TABLE x DROP COLUMN IF EXISTS y;`,
  );
  const DROPS = [BASELINE, STEP1, STEP2];
  const NOW = new Date("2027-01-20T12:00:00Z");
  const daysAgo = (days: number) =>
    new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
  const plan = (
    rows: { name: string; appliedAt?: Date | null }[],
    target: "us" | "eu" | "local" | "self-host",
  ) =>
    planMigrations(
      DROPS,
      recorded([{ name: BASELINE.name }, ...rows], false, DROPS),
      target,
      NOW,
    );

  it("reads them", () => {
    expect(requirementsOf(STEP2.sql)).toEqual([
      { folder: STEP1.name, days: 7 },
    ]);
    expect(requirementsOf(TIMED)).toEqual([]);
    expect(requirementsOf("-- requires: step 1 first")).toBeNull();
  });

  it.each(["us", "eu"] as const)(
    "%s: waits while the required folder is pending",
    (target) => {
      expect(plan([], target)).toEqual({
        pending: [STEP1.name, STEP2.name],
        problems: [
          `${STEP2.name} waits until ${STEP1.name} has been applied for 7 days: it is not applied yet (docs/ops/migrations.md#rules)`,
        ],
      });
    },
  );

  it.each(["us", "eu"] as const)(
    "%s: waits until the required folder is old enough",
    (target) => {
      expect(
        plan([{ name: STEP1.name, appliedAt: daysAgo(6.9) }], target).problems,
      ).toEqual([
        `${STEP2.name} waits until ${STEP1.name} has been applied for 7 days: applied 2027-01-13, not before 2027-01-20T14:24:00.000Z`,
      ]);
      expect(
        plan([{ name: STEP1.name, appliedAt: null }], target).problems,
      ).toEqual([
        `${STEP2.name} waits until ${STEP1.name} has been applied for 7 days: its applied_at is unknown`,
      ]);
      expect(
        plan([{ name: STEP1.name, appliedAt: daysAgo(7) }], target),
      ).toEqual({ pending: [STEP2.name], problems: [] });
    },
  );

  it.each(["local", "self-host"] as const)(
    "%s: applies both steps together",
    (target) => {
      expect(plan([], target)).toEqual({
        pending: [STEP1.name, STEP2.name],
        problems: [],
      });
    },
  );

  it.each(["us", "local"] as const)(
    "%s: refuses requires lines it can't follow",
    (target) => {
      const bad = (line: string) =>
        planMigrations(
          [BASELINE, STEP1, migration(STEP2.name, `${TIMED}${line}\n`)],
          recorded([{ name: BASELINE.name }]),
          target,
          NOW,
        ).problems;
      expect(bad(`-- requires: ${STEP1.name} first`)).toEqual([
        `${STEP2.name}: unreadable requires line (want: -- requires: <folder> applied at least <n> days ago)`,
      ]);
      expect(
        bad("-- requires: 20270102000000_missing applied at least 7 days ago"),
      ).toEqual([
        `${STEP2.name}: requires 20270102000000_missing, no earlier folder of drizzle/`,
      ]);
      expect(
        bad(`-- requires: ${STEP2.name} applied at least 7 days ago`),
      ).toEqual([
        `${STEP2.name}: requires ${STEP2.name}, no earlier folder of drizzle/`,
      ]);
    },
  );

  it("drop step 2 (L4-12) waits 7 days after drop step 1 (L4-11)", () => {
    const local = readLocal();
    const step1 = "20261220201226_drop_connection_keyword_step1";
    const step2 = "20261220203403_drop_connection_keyword";
    const before = local.filter(({ name }) => name < step1);
    const appliedOn = (at: Date) =>
      planMigrations(
        local,
        recorded(
          [
            ...before.map(({ name }) => ({ name })),
            { name: step1, appliedAt: at },
          ],
          false,
          local,
        ),
        "eu",
        NOW,
      );
    expect(appliedOn(daysAgo(6)).problems).toEqual([
      expect.stringContaining(`${step2} waits until ${step1}`),
    ]);
    expect(appliedOn(daysAgo(7))).toEqual({
      pending: local.filter(({ name }) => name > step1).map(({ name }) => name),
      problems: [],
    });
  });

  it("checks pending migrations only", () => {
    expect(
      plan(
        [
          { name: STEP1.name, appliedAt: daysAgo(1) },
          { name: STEP2.name, appliedAt: daysAgo(0) },
        ],
        "us",
      ),
    ).toEqual({ pending: [], problems: [] });
  });
});

describe("readLocal", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const folder = (name: string, sql: string) => {
    dir ??= mkdtempSync(join(tmpdir(), "history-test-"));
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, "migration.sql"), sql);
    return dir;
  };

  it("reads drizzle/ with the migrator's sha256 of each file", () => {
    const local = readLocal();
    expect(local[0]?.name).toMatch(/^\d{14}_baseline$/);
    for (const { sql, hash } of local) {
      expect(hash).toBe(createHash("sha256").update(sql).digest("hex"));
    }
  });

  it("sorts by name and ignores entries without migration.sql", () => {
    folder("20270101000000_b", "b");
    const root = folder("20260101000000_a", "a");
    mkdirSync(join(root, "notes"));
    writeFileSync(join(root, "README.md"), "x");
    expect(readLocal(root).map((m) => m.name)).toEqual([
      "20260101000000_a",
      "20270101000000_b",
    ]);
  });

  it("refuses a folder the migrator would apply but is misnamed", () => {
    const root = folder("add_y", "x");
    expect(() => readLocal(root)).toThrow("unexpected migration folders");
  });
});

describe("readRecorded", () => {
  const state = (overrides: Record<string, boolean>) => ({
    schema: true,
    usage: true,
    table: true,
    select: true,
    rls: false,
    prisma: false,
    ...overrides,
  });
  const client = (first: Record<string, boolean>, rows: unknown[] = []) => ({
    query: vi
      .fn()
      .mockResolvedValueOnce({ rows: [state(first)] })
      .mockResolvedValueOnce({ rows }),
  });

  it("no history table: nothing recorded, no second query", async () => {
    const c = client({ schema: false, usage: false, table: false });
    await expect(readRecorded(c)).resolves.toEqual({
      rows: [],
      prismaBuilt: false,
    });
    expect(c.query).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ usage: false }, "no USAGE on schema drizzle"],
    [{ select: false }, "cannot SELECT drizzle.__drizzle_migrations"],
    [{ rls: true }, "row level security is on"],
  ])("%j: refused", async (first, message) => {
    await expect(readRecorded(client(first))).rejects.toThrow(message);
  });

  it("RLS with a policy that shows rows: read", async () => {
    const rows = [
      { id: 1, hash: "h", name: BASELINE.name, appliedAt: new Date(0) },
    ];
    await expect(
      readRecorded(client({ rls: true, prisma: true }, rows)),
    ).resolves.toEqual({ rows, prismaBuilt: true });
  });
});

describe("migrationsDir", () => {
  it("defaults to drizzle/", () => {
    expect(migrationsDir("eu", [])).toBe(DRIZZLE_MIGRATIONS_DIR);
  });

  it("--dir: local only", () => {
    expect(migrationsDir("local", ["--dir", "/tmp/x"])).toBe("/tmp/x");
    expect(() => migrationsDir("us", ["--dir", "/tmp/x"])).toThrow(
      "--dir is for local runs only",
    );
  });

  it.each([["--dir"], ["--force"], ["--dir", "/tmp/x", "extra"]])(
    "refuses %j",
    (...args) => {
      expect(() => migrationsDir("local", args)).toThrow(
        "unexpected arguments",
      );
    },
  );
});
