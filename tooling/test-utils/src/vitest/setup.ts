import { afterAll, beforeAll } from "vitest";

import { applyEnv, baseTestEnv } from "../env";
import { closeTestPool, createWorkerDatabase } from "../pg";

/**
 * Vitest setupFiles entry for integration-style projects: gives this worker
 * its own database (cloned from the template) and Redis logical DB, and a
 * synthetic environment. NODE_ENV stays "test" here; code under test is
 * loaded through importForRegion(..., { env: "harness" }).
 */
const { NODE_ENV: _nodeEnv, ...env } = baseTestEnv();
applyEnv(env);

beforeAll(async () => {
  await createWorkerDatabase();
});

afterAll(async () => {
  await closeTestPool();
});
