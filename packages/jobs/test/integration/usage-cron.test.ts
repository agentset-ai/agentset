/**
 * reset-usage (the daily usage cron) on the harness (L4-06): organizations
 * not checked for 12 hours are read 100 at a time, oldest check first. Those
 * whose billing cycle starts today (the creation day when they never
 * subscribed) get their search usage reset and the pages deleted during the
 * cycle released; the others only get checked. Recently checked
 * organizations are not touched. The loop ends once every organization is
 * checked (a dropped `lt` filter would never end it). Overlapping runs
 * release a cycle's deleted pages once.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getTestPool, truncateAll } from "@agentset/test-utils/pg";
import { createSeeder, seedDate } from "@agentset/test-utils/seed";

import type { Jobs } from "./harness";
import { loadJobs, resetRuntime, runTask, sql, waitCount } from "./harness";

const SCHEDULE = {
  type: "DECLARATIVE",
  timestamp: new Date(),
  timezone: "UTC",
  scheduleId: "sched_reset_usage",
  upcoming: [],
};

const HOUR = 60 * 60 * 1000;

interface Usage {
  totalPages: number;
  deletedPages: number;
  searchUsage: number;
  /** usageLastChecked within the last minute (UTC, like Prisma wrote it) */
  checkedNow: boolean;
}

/** Usage columns per organization id (pg parses timestamps locally, R7). */
const usage = async () =>
  Object.fromEntries(
    (
      await sql<Usage & { id: string }>(
        `SELECT id, "totalPages", "deletedPages", "searchUsage",
                "usageLastChecked" > timezone('utc', now()) - interval '1 minute'
                  AS "checkedNow"
           FROM organization ORDER BY id`,
      )
    ).map(({ id, ...row }) => [id, row]),
  );

/** Resolves once a query on the worker database waits for a row lock. */
const waitForLockWait = async () => {
  for (let i = 0; i < 200; i++) {
    const [row] = await sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    if (row && row.n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("no query waited for the row lock");
};

for (const region of ["us", "eu"] as const) {
  describe(`reset-usage cron (${region})`, () => {
    let jobs: Jobs;

    beforeAll(async () => {
      jobs = await loadJobs(region);
    });
    afterAll(() => jobs.dispose());

    beforeEach(async () => {
      await truncateAll();
      await resetRuntime();
    });

    it("resets the organizations whose cycle starts today and checks the rest", async () => {
      const seed = createSeeder();
      // the task compares days in the process zone, so does the test
      const today = new Date().getDate();
      const otherDay = (today % 28) + 1;
      // noon local time on that day of a 31-day month
      const createdOn = (day: number) => new Date(2025, 0, day, 12);
      const stale = seedDate(0);
      const counters = { totalPages: 100, deletedPages: 5, searchUsage: 42 };

      for (const [id, overrides] of [
        // cycle starts today: usage reset, deleted pages released
        ["a-reset", { billingCycleStart: today }],
        // fractional pages
        [
          "b-reset-fraction",
          { billingCycleStart: today, totalPages: 10.75, deletedPages: 2.5 },
        ],
        // nothing deleted this cycle
        ["c-reset-none", { billingCycleStart: today, deletedPages: 0 }],
        // never subscribed: the creation day is the cycle start
        [
          "d-reset-created",
          { billingCycleStart: null, createdAt: createdOn(today) },
        ],
        // another day: only checked
        ["e-check", { billingCycleStart: otherDay }],
        [
          "f-check-created",
          { billingCycleStart: null, createdAt: createdOn(otherDay) },
        ],
        // checked 13 hours ago: due
        [
          "g-due",
          {
            billingCycleStart: today,
            usageLastChecked: new Date(Date.now() - 13 * HOUR),
          },
        ],
        // checked an hour ago: not due, even on its cycle start
        [
          "h-recent",
          {
            billingCycleStart: today,
            usageLastChecked: new Date(Date.now() - HOUR),
          },
        ],
      ] as const) {
        await seed.organization({
          id,
          slug: id,
          usageLastChecked: stale,
          ...counters,
          ...overrides,
        });
      }
      // owners are loaded with each organization (10 at most)
      for (let i = 0; i < 12; i++) {
        await seed.user({ id: `owner${i}` });
        await seed.member({ organizationId: "a-reset", userId: `owner${i}` });
      }
      const recentBefore = await sql<{ usageLastChecked: Date }>(
        `SELECT "usageLastChecked" FROM organization WHERE id = 'h-recent'`,
      );

      const run = await runTask(jobs.tasks.usageCron, SCHEDULE);

      expect(run.error).toBeUndefined();
      expect(waitCount()).toBe(0);
      const reset = { searchUsage: 0, checkedNow: true };
      const checked = { ...counters, checkedNow: true };
      expect(await usage()).toEqual({
        "a-reset": { ...reset, totalPages: 95, deletedPages: 0 },
        "b-reset-fraction": { ...reset, totalPages: 8.25, deletedPages: 0 },
        "c-reset-none": { ...reset, totalPages: 100, deletedPages: 0 },
        "d-reset-created": { ...reset, totalPages: 95, deletedPages: 0 },
        "e-check": checked,
        "f-check-created": checked,
        "g-due": { ...reset, totalPages: 95, deletedPages: 0 },
        "h-recent": { ...counters, checkedNow: false },
      });
      expect(
        await sql<{ usageLastChecked: Date }>(
          `SELECT "usageLastChecked" FROM organization WHERE id = 'h-recent'`,
        ),
      ).toEqual(recentBefore);
    });

    it("releases deleted pages once when another run releases them first", async () => {
      await createSeeder().organization({
        id: "overlap",
        slug: "overlap",
        billingCycleStart: new Date().getDate(),
        usageLastChecked: seedDate(0),
        totalPages: 100,
        deletedPages: 5,
        searchUsage: 42,
      });

      // another run holds the row: this run reads deletedPages = 5, then its
      // release waits; the other run releases the 5 pages and commits
      const other = await getTestPool().connect();
      try {
        await other.query("BEGIN");
        await other.query(
          `SELECT 1 FROM organization WHERE id = 'overlap' FOR UPDATE`,
        );
        const run = runTask(jobs.tasks.usageCron, SCHEDULE);
        await waitForLockWait();
        await other.query(
          `UPDATE organization
              SET "totalPages" = "totalPages" - 5, "deletedPages" = 0
            WHERE id = 'overlap'`,
        );
        await other.query("COMMIT");
        expect((await run).error).toBeUndefined();
      } finally {
        other.release();
      }

      // deletedPages no longer holds the observed 5: not released twice
      expect(await usage()).toEqual({
        overlap: {
          totalPages: 95,
          deletedPages: 0,
          searchUsage: 0,
          checkedNow: true,
        },
      });
    });

    it("works through more organizations than one page, then stops", async () => {
      // 230 due organizations, none on its cycle start
      const otherDay = (new Date().getDate() % 28) + 1;
      await sql(
        `INSERT INTO organization (id, name, slug, "billingCycleStart",
                                   "searchUsage", "createdAt", "usageLastChecked")
         SELECT 'bulk' || lpad(i::text, 3, '0'), 'Bulk ' || i,
                'bulk-' || i, $1, 7,
                '2025-01-01 00:00:00'::timestamp + i * interval '1 minute',
                '2025-01-01 00:00:00'::timestamp + (230 - i) * interval '1 hour'
           FROM generate_series(1, 230) AS i`,
        [otherDay],
      );

      const run = await runTask(jobs.tasks.usageCron, SCHEDULE);

      expect(run.error).toBeUndefined();
      const rows = Object.values(await usage());
      expect(rows).toHaveLength(230);
      expect(rows.every((row) => row.checkedNow)).toBe(true);
      expect(rows.every((row) => row.searchUsage === 7)).toBe(true);
    });

    it("does nothing when every organization was checked recently", async () => {
      const seed = createSeeder();
      await seed.organization({
        id: "recent",
        slug: "recent",
        billingCycleStart: new Date().getDate(),
        searchUsage: 42,
        usageLastChecked: new Date(Date.now() - HOUR),
      });

      const run = await runTask(jobs.tasks.usageCron, SCHEDULE);

      expect(run.error).toBeUndefined();
      expect(await usage()).toEqual({
        recent: {
          totalPages: 0,
          deletedPages: 0,
          searchUsage: 42,
          checkedNow: false,
        },
      });
    });
  });
}
