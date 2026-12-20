import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { regionTestEnv } from "@agentset/test-utils/env";

import { isolatedEnv } from "../helpers/env";

type Env = Record<string, string | undefined>;

const webRoot = fileURLToPath(new URL("../../", import.meta.url));

// what Vercel sets while building a deployment (no NEXT_PUBLIC_VERCEL_ENV:
// Vercel exposes it to Next builds only)
const VERCEL_BUILD = { CI: "1", VERCEL: "1", VERCEL_ENV: "production" };

const BAD_ASSETS_URL = "assets-bucket-without-scheme";

/**
 * Loads vite.config.ts, the first thing `vite build` does, in a fresh
 * process with only `env` (no .env files), and prints its `define`.
 */
const loadStartConfig = (env: Env) => {
  const result = spawnSync(
    "bun",
    [
      "--no-env-file",
      "-e",
      `const config = await (await import("./vite.config.ts")).default({ command: "build", mode: "production" });
       console.log("config loaded " + JSON.stringify(config.define));`,
    ],
    { cwd: webRoot, env: isolatedEnv(env), encoding: "utf8", timeout: 90_000 },
  );
  const output = `${result.stdout}${result.stderr}`;
  const define = /config loaded (.*)/.exec(result.stdout)?.[1];
  return {
    ...result,
    output,
    define: define ? (JSON.parse(define) as Record<string, string>) : {},
  };
};

describe("Start build config", () => {
  it.each(["us", "eu"] as const)(
    "loads a valid %s config and inlines the public env",
    (region) => {
      const result = loadStartConfig({
        ...regionTestEnv(region),
        ...VERCEL_BUILD,
      });

      expect(result.output).toContain("config loaded");
      expect(result.status).toBe(0);
      expect(result.define["process.env.NEXT_PUBLIC_VERCEL_ENV"]).toBe(
        '"production"',
      );
      expect(result.define["process.env.NEXT_PUBLIC_DEPLOYMENT_REGION"]).toBe(
        JSON.stringify(region),
      );
      expect(
        Object.keys(result.define).every((key) =>
          key.startsWith("process.env.NEXT_PUBLIC_"),
        ),
      ).toBe(true);
      if (region === "eu") {
        expect(
          result.define["process.env.NEXT_PUBLIC_ASSETS_HOSTNAME"],
        ).toBeDefined();
      } else {
        expect(result.define).not.toHaveProperty(
          "process.env.NEXT_PUBLIC_ASSETS_HOSTNAME",
        );
      }
    },
    90_000,
  );

  it("fails the eu build with a bad ASSETS_S3_URL, naming only the variable", () => {
    const result = loadStartConfig({
      ...regionTestEnv("eu"),
      ...VERCEL_BUILD,
      ASSETS_S3_URL: BAD_ASSETS_URL,
    });

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("ASSETS_S3_URL");
    expect(result.output).not.toContain(BAD_ASSETS_URL);
  }, 90_000);

  it("fails the eu build when an eu check fails", () => {
    const result = loadStartConfig({
      ...regionTestEnv("eu"),
      ...VERCEL_BUILD,
      NEXT_PUBLIC_HOSTING_CNAME: undefined,
    });

    expect(result.status).not.toBe(0);
    expect(result.output).toContain(
      "NEXT_PUBLIC_HOSTING_CNAME is required in the EU region",
    );
  }, 90_000);

  it("fails an eu build pointed at a US function region", () => {
    const result = loadStartConfig({
      ...regionTestEnv("eu"),
      ...VERCEL_BUILD,
      FUNCTION_REGIONS: "iad1",
    });

    expect(result.status).not.toBe(0);
    expect(result.output).toContain("FUNCTION_REGIONS: the EU build runs only");
  }, 90_000);

  it("skips validation with SKIP_ENV_VALIDATION=1", () => {
    const result = loadStartConfig({
      ...regionTestEnv("eu"),
      ...VERCEL_BUILD,
      ASSETS_S3_URL: BAD_ASSETS_URL,
      NEXT_PUBLIC_HOSTING_CNAME: undefined,
      SKIP_ENV_VALIDATION: "1",
    });

    expect(result.output).toContain("config loaded");
    expect(result.status).toBe(0);
  }, 90_000);
});
