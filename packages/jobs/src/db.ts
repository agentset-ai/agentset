import { locals, tasks } from "@trigger.dev/sdk";

import { checkRuntimeTimezone } from "@agentset/db/timezone";
import { createTriggerPrisma } from "@agentset/db/trigger";

import { assertJobsEuConfig, assertJobsRunRegion } from "./region-guard";

type Db = ReturnType<typeof createTriggerPrisma>;
const DbLocal = locals.create<Db>("db");

export function getDb(): Db {
  return locals.getOrThrow(DbLocal);
}

tasks.middleware("db", async ({ ctx, next }) => {
  // Fails the run before connecting when it runs in the wrong region or the
  // EU config is invalid
  assertJobsRunRegion({
    region: ctx.run.region,
    environmentType: ctx.environment.type,
  });
  assertJobsEuConfig();
  // GR11: log-only until L4-06 makes it throw
  checkRuntimeTimezone("jobs");

  const db = locals.set(DbLocal, createTriggerPrisma());

  await db.$connect();
  await next();
  await db.$disconnect();
});

// Disconnect when the run is paused
tasks.onWait("db", async () => {
  const db = getDb();
  await db.$disconnect();
});

// Reconnect when the run is resumed
tasks.onResume("db", async () => {
  const db = getDb();
  await db.$connect();
});
