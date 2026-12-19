import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { regionTestEnv } from "@agentset/test-utils/env";

import { isolatedEnv } from "./helpers/env";

type Env = Record<string, string | undefined>;

const webRoot = fileURLToPath(new URL("../", import.meta.url));

// what Vercel sets while building a production deployment
const VERCEL_BUILD = {
  CI: "1",
  VERCEL: "1",
  VERCEL_ENV: "production",
  NEXT_PUBLIC_VERCEL_ENV: "production",
};

const BAD_ASSETS_URL = "assets-bucket-without-scheme";

/**
 * Loads next.config.ts, which imports src/env.server.ts, the first thing
 * `next build` does, in a fresh process with only `env` (no .env files).
 */
const loadBuildConfig = (env: Env) => {
  const result = spawnSync(
    "bun",
    [
      "--no-env-file",
      "-e",
      'await (await import("./next.config.ts")).default; console.log("config loaded")',
    ],
    { cwd: webRoot, env: isolatedEnv(env), encoding: "utf8", timeout: 60_000 },
  );
  return { ...result, output: `${result.stdout}${result.stderr}` };
};

describe("build-time env validation", () => {
  it.each(["us", "eu"] as const)("loads a valid %s config", (region) => {
    const result = loadBuildConfig({
      ...regionTestEnv(region),
      ...VERCEL_BUILD,
    });

    expect(result.output).toContain("config loaded");
    expect(result.status).toBe(0);
  });

  it("fails the eu build with a bad ASSETS_S3_URL, naming only the variable", () => {
    const result = loadBuildConfig({
      ...regionTestEnv("eu"),
      ...VERCEL_BUILD,
      ASSETS_S3_URL: BAD_ASSETS_URL,
    });

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("ASSETS_S3_URL");
    expect(result.output).not.toContain(BAD_ASSETS_URL);
  });

  it("fails the eu build when an eu check fails", () => {
    const result = loadBuildConfig({
      ...regionTestEnv("eu"),
      ...VERCEL_BUILD,
      NEXT_PUBLIC_HOSTING_CNAME: undefined,
    });

    expect(result.status).not.toBe(0);
    expect(result.output).toContain(
      "NEXT_PUBLIC_HOSTING_CNAME is required in the EU region",
    );
  });

  it("skips validation with SKIP_ENV_VALIDATION=1", () => {
    const result = loadBuildConfig({
      ...regionTestEnv("eu"),
      ...VERCEL_BUILD,
      ASSETS_S3_URL: BAD_ASSETS_URL,
      NEXT_PUBLIC_HOSTING_CNAME: undefined,
      SKIP_ENV_VALIDATION: "1",
    });

    expect(result.output).toContain("config loaded");
    expect(result.status).toBe(0);
  });
});
