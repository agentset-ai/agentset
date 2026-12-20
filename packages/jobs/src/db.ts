import { locals, tasks } from "@trigger.dev/sdk";

import type { TriggerClients } from "@agentset/db/trigger";
import { checkRuntimeTimezone } from "@agentset/db/timezone";
import { createTriggerClients } from "@agentset/db/trigger";

import { assertJobsEuConfig, assertJobsRunRegion } from "./region-guard";

// One pg.Pool per run for both ORMs, ended while the run waits; the clients
// follow the current pool, so tasks may keep them across waits
const ClientsLocal = locals.create<TriggerClients>("db");

/** Prisma, for tasks not yet ported (L4-05, L4-06). */
export function getDb(): TriggerClients["prisma"] {
  return locals.getOrThrow(ClientsLocal).prisma;
}

/** Drizzle on the run's pool. */
export function getDrizzle(): TriggerClients["drizzle"] {
  return locals.getOrThrow(ClientsLocal).drizzle;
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

  const clients = locals.set(ClientsLocal, createTriggerClients());

  try {
    await clients.connect();
    await next();
  } finally {
    // also after a failed run; a failed close must not fail (and retry) it
    await clients.close().catch(() => undefined);
  }
});

// End the pool while the run is paused
tasks.onWait("db", async () => {
  await locals.getOrThrow(ClientsLocal).suspend();
});

// A new pool on resume
tasks.onResume("db", async () => {
  await locals.getOrThrow(ClientsLocal).resume();
});
