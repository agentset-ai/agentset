/**
 * Playwright webServer for the app under test (E2E_TARGET=next):
 *   1. e2e database from the slot's template (drizzle migrations), base world
 *      seeded, the e2e Redis logical DB flushed;
 *   2. `next build` with the synthetic e2e env (skipped with E2E_SKIP_BUILD=1
 *      when the last e2e build used the same config);
 *   3. `next start` on E2E_PORT, outbound calls routed to the fakes server
 *      (fakes/preload.ts).
 *
 *   bun e2e/scripts/serve.ts
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import pg from "pg";

import { databaseUrl, ensureTemplateDatabase } from "@agentset/test-utils/pg";
import { redisCommand } from "@agentset/test-utils/redis";

import { FAKES_URL } from "../support/config";
import {
  assertE2EEnvironment,
  childEnv,
  e2eDatabase,
  harness,
  port,
  redisToken,
  region,
  serverEnv,
  skipBuild,
  target,
  webRoot,
} from "../support/env";
import { closePool, getPool, seedWorld } from "../support/world";

if (target !== "next") {
  throw new Error(`E2E_TARGET=${target} is not wired yet (L3-04)`);
}

const log = (message: string) => console.log(`[e2e serve] ${message}`);

const prepareDatabase = async () => {
  await ensureTemplateDatabase(harness);
  const admin = new pg.Client({
    connectionString: databaseUrl(harness, "postgres"),
  });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS "${e2eDatabase}" WITH (FORCE)`);
    await admin.query(
      `CREATE DATABASE "${e2eDatabase}" TEMPLATE "${harness.templateDb}"`,
    );
  } finally {
    await admin.end();
  }
  await seedWorld(getPool());
  await closePool();
  await redisCommand(["FLUSHDB"], { token: redisToken, url: harness.srhUrl });
  log(`database ${e2eDatabase} seeded, redis ${redisToken} flushed`);
};

const env = serverEnv(region);
const next = createRequire(join(webRoot, "package.json")).resolve(
  "next/dist/bin/next",
);
const stampPath = join(webRoot, ".next", "e2e-build.json");
const buildStamp = createHash("sha256")
  .update(
    JSON.stringify(
      Object.entries(env)
        .filter(([key]) => key.startsWith("NEXT_PUBLIC_") || key === "PORT")
        .sort(),
    ),
  )
  .digest("hex");

const build = () => {
  if (
    skipBuild &&
    existsSync(stampPath) &&
    readFileSync(stampPath, "utf8") === buildStamp
  ) {
    log("reusing the last e2e build (E2E_SKIP_BUILD=1)");
    return;
  }
  log(`next build (${region})`);
  const result = spawnSync("node", [next, "build"], {
    cwd: webRoot,
    env: childEnv(env),
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
  writeFileSync(stampPath, buildStamp);
};

const start = () => {
  log(`next start on :${port} (${region}), fakes at ${FAKES_URL}`);
  const preload = join(webRoot, "e2e/fakes/preload.ts");
  const child = spawn("node", [next, "start", "-p", String(port)], {
    cwd: webRoot,
    env: childEnv({
      ...env,
      E2E_FAKES_URL: FAKES_URL,
      NODE_OPTIONS: `--import=${preload} --no-warnings=ExperimentalWarning`,
    }),
    stdio: "inherit",
  });
  const stop = (signal: NodeJS.Signals) => child.kill(signal);
  process.on("SIGTERM", () => stop("SIGTERM"));
  process.on("SIGINT", () => stop("SIGINT"));
  child.on("exit", (code) => process.exit(code ?? 0));
};

assertE2EEnvironment("e2e serve");
await prepareDatabase();
build();
start();
