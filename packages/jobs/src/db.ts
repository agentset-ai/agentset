import { locals, tasks } from "@trigger.dev/sdk";

import type { TriggerRunDb } from "@agentset/db/trigger";
import { checkRuntimeTimezone } from "@agentset/db/timezone";
import { createTriggerRunDb } from "@agentset/db/trigger";

import { assertJobsEuConfig, assertJobsRunRegion } from "./region-guard";

// One pg.Pool per run, ended while the run waits; `db` follows the current
// pool, so tasks may keep it across waits
const DbLocal = locals.create<TriggerRunDb>("db");

/** Drizzle on the run's pool. */
export function getDrizzle(): TriggerRunDb["db"] {
  return locals.getOrThrow(DbLocal).db;
}

tasks.middleware("db", async ({ ctx, next }) => {
  // Fails the run before connecting when it runs in the wrong region or the
  // EU config is invalid
  assertJobsRunRegion({
    region: ctx.run.region,
    environmentType: ctx.environment.type,
  });
  assertJobsEuConfig();
  // GR11: log-only until prod logs show UTC in both regions
  checkRuntimeTimezone("jobs");

  const run = locals.set(DbLocal, createTriggerRunDb());

  try {
    await next();
  } finally {
    // also after a failed run; a failed close must not fail (and retry) it
    await run.close().catch(() => undefined);
  }
});

// End the pool while the run is paused; the first query after the resume
// opens a new one
tasks.onWait("db", async () => {
  await locals.getOrThrow(DbLocal).suspend();
});
