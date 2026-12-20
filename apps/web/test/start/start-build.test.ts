import { describe, expect, it } from "vitest";

import { EU_VERCEL_REGIONS } from "@agentset/utils";

import {
  assetsHostname,
  posthogRouteRules,
  publicDefines,
  resolveFunctionRegions,
} from "../../start-build";

const regions = (env: Record<string, string>, isEu: boolean) =>
  resolveFunctionRegions(env, { isEu, euRegions: EU_VERCEL_REGIONS });

describe("resolveFunctionRegions", () => {
  it("defaults to one region per deployment", () => {
    expect(regions({}, false)).toEqual(["iad1"]);
    expect(regions({}, true)).toEqual(["fra1"]);
  });

  it("reads FUNCTION_REGIONS", () => {
    expect(regions({ FUNCTION_REGIONS: "sfo1, iad1" }, false)).toEqual([
      "sfo1",
      "iad1",
    ]);
    expect(regions({ FUNCTION_REGIONS: "fra1,cdg1" }, true)).toEqual([
      "fra1",
      "cdg1",
    ]);
  });

  it("rejects what is not a region id", () => {
    expect(() => regions({ FUNCTION_REGIONS: "us-east-1" }, false)).toThrow(
      /^FUNCTION_REGIONS: not a Vercel region id: us-east-1$/,
    );
  });

  it("keeps the EU build in the EU regions", () => {
    expect(() => regions({ FUNCTION_REGIONS: "fra1,iad1" }, true)).toThrow(
      /^FUNCTION_REGIONS: the EU build runs only in fra1, cdg1, arn1, dub1 \(got iad1\)$/,
    );
  });

  it("keeps the US build out of the EU regions", () => {
    expect(() => regions({ FUNCTION_REGIONS: "fra1" }, false)).toThrow(
      /^FUNCTION_REGIONS: the US build may not run in the EU regions/,
    );
  });
});

describe("publicDefines", () => {
  const env = {
    NEXT_PUBLIC_DEPLOYMENT_REGION: "eu",
    NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
    NEXT_PUBLIC_EMPTY: "",
    VERCEL_ENV: "preview",
    ASSETS_S3_URL: "https://assets.eu.example/path",
    DATABASE_URL: "postgresql://never-inlined",
    BETTER_AUTH_SECRET: "never-inlined",
  };

  it("inlines NEXT_PUBLIC_* only, VERCEL_ENV as NEXT_PUBLIC_VERCEL_ENV, EU assets host", () => {
    expect(publicDefines(env, { isEu: true })).toEqual({
      "process.env.NEXT_PUBLIC_APP_HOSTNAME": '"eu.agentset.ai"',
      "process.env.NEXT_PUBLIC_ASSETS_HOSTNAME": '"assets.eu.example"',
      "process.env.NEXT_PUBLIC_DEPLOYMENT_REGION": '"eu"',
      "process.env.NEXT_PUBLIC_EMPTY": '""',
      "process.env.NEXT_PUBLIC_VERCEL_ENV": '"preview"',
    });
  });

  it("keeps an explicit NEXT_PUBLIC_VERCEL_ENV", () => {
    expect(
      publicDefines(
        { NEXT_PUBLIC_VERCEL_ENV: "production", VERCEL_ENV: "preview" },
        { isEu: false },
      ),
    ).toEqual({ "process.env.NEXT_PUBLIC_VERCEL_ENV": '"production"' });
  });

  it("has no assets host on US, nothing for unset variables", () => {
    expect(
      publicDefines({ ASSETS_S3_URL: env.ASSETS_S3_URL }, { isEu: false }),
    ).toEqual({});
  });

  it("skips an unparsable ASSETS_S3_URL (env validation reports it)", () => {
    expect(assetsHostname("not a url")).toBeUndefined();
    expect(assetsHostname(undefined)).toBeUndefined();
    expect(
      publicDefines({ ASSETS_S3_URL: "not a url" }, { isEu: true }),
    ).toEqual({});
  });
});

describe("posthogRouteRules", () => {
  it("proxies PostHog where product analytics run, static assets first", () => {
    expect(Object.entries(posthogRouteRules(true))).toEqual([
      [
        "/_proxy/posthog/ingest/static/**",
        { proxy: "https://us-assets.i.posthog.com/static/**" },
      ],
      ["/_proxy/posthog/ingest/**", { proxy: "https://us.i.posthog.com/**" }],
    ]);
  });

  it("has no proxy elsewhere", () => {
    expect(posthogRouteRules(false)).toEqual({});
  });
});
