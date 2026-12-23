import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";
import { callRoute } from "./helpers/start-route";

type WebEnv = {
  NEXT_PUBLIC_APP_NAME: string;
  NEXT_PUBLIC_APP_SHORT_DOMAIN: string;
  NEXT_PUBLIC_VERCEL_ENV: "development" | "preview" | "production";
  NEXT_PUBLIC_APP_HOSTNAME?: string;
  NEXT_PUBLIC_API_HOSTNAME?: string;
  NEXT_PUBLIC_HOSTING_CNAME?: string;
};

type Scenario = {
  region: "us" | "eu";
  env: Partial<WebEnv>;
  port?: string;
};

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
  NEXT_PUBLIC_HOSTING_CNAME: "cname.eu.agentset.ai",
};

const load = async ({ region, env, port }: Scenario) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  vi.stubEnv("PORT", port);
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "development",
      ...env,
    },
  }));

  return {
    constants: await import("@/lib/constants"),
    hosts: await import("@/lib/host-rewrite"),
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
});

describe("hostname constants", () => {
  it.each<[string, Scenario, Record<string, unknown>]>([
    [
      "us production",
      { region: "us", env: { NEXT_PUBLIC_VERCEL_ENV: "production" } },
      {
        APP_HOSTNAME: "app.agentset.ai",
        APP_DOMAIN: "https://app.agentset.ai",
        API_HOSTNAME: "api.agentset.ai",
        API_DOMAIN: "https://api.agentset.ai",
        HOSTING_CNAME: "cname.agentset.ai",
      },
    ],
    [
      "us preview",
      { region: "us", env: { NEXT_PUBLIC_VERCEL_ENV: "preview" } },
      {
        APP_HOSTNAME: "staging.agentset.ai",
        APP_DOMAIN: "https://staging.agentset.ai",
        API_HOSTNAME: "api-staging.agentset.ai",
        API_DOMAIN: "https://api-staging.agentset.ai",
        HOSTING_CNAME: "cname.agentset.ai",
      },
    ],
    [
      "us development",
      { region: "us", env: {} },
      {
        APP_HOSTNAME: "localhost:3000",
        APP_DOMAIN: "http://localhost:3000",
        API_HOSTNAME: "api.localhost:3000",
        API_DOMAIN: "http://api.localhost:3000",
        HOSTING_CNAME: "cname.agentset.ai",
      },
    ],
    [
      "us development on a custom port",
      { region: "us", env: {}, port: "4000" },
      {
        APP_DOMAIN: "http://localhost:4000",
        API_DOMAIN: "http://api.localhost:4000",
      },
    ],
    [
      "us with a custom short domain",
      {
        region: "us",
        env: {
          NEXT_PUBLIC_VERCEL_ENV: "production",
          NEXT_PUBLIC_APP_SHORT_DOMAIN: "acme.org",
        },
      },
      {
        APP_DOMAIN: "https://app.acme.org",
        API_DOMAIN: "https://api.acme.org",
        HOSTING_CNAME: "cname.acme.org",
      },
    ],
    [
      "eu production",
      {
        region: "eu",
        env: { NEXT_PUBLIC_VERCEL_ENV: "production", ...EU_HOSTNAMES },
      },
      {
        APP_HOSTNAME: "eu.agentset.ai",
        APP_DOMAIN: "https://eu.agentset.ai",
        API_HOSTNAME: "api.eu.agentset.ai",
        API_DOMAIN: "https://api.eu.agentset.ai",
        HOSTING_CNAME: "cname.eu.agentset.ai",
      },
    ],
  ])("resolves %s", async (_label, scenario, expected) => {
    const { constants } = await load(scenario);

    expect(constants).toMatchObject(expected);
  });

  it.each(["production", "preview", "development"] as const)(
    "keeps the us host sets unchanged (%s)",
    async (vercelEnv) => {
      const { constants } = await load({
        region: "us",
        env: { NEXT_PUBLIC_VERCEL_ENV: vercelEnv },
      });

      expect([...constants.APP_HOSTNAMES]).toEqual([
        "app.agentset.ai",
        "staging.agentset.ai",
        "localhost:3000",
      ]);
      expect([...constants.API_HOSTNAMES]).toEqual([
        "api.agentset.ai",
        "api-staging.agentset.ai",
        "api.localhost:3000",
      ]);
    },
  );

  it("routes the eu hosts to the app and api", async () => {
    const { constants } = await load({
      region: "eu",
      env: { NEXT_PUBLIC_VERCEL_ENV: "production", ...EU_HOSTNAMES },
    });

    expect(constants.APP_HOSTNAMES.has("eu.agentset.ai")).toBe(true);
    expect(constants.API_HOSTNAMES.has("api.eu.agentset.ai")).toBe(true);
    expect(constants.APP_HOSTNAMES.has("api.eu.agentset.ai")).toBe(false);
    expect(constants.APP_HOSTNAMES.has("cname.eu.agentset.ai")).toBe(false);
    expect(constants.API_HOSTNAMES.has("cname.eu.agentset.ai")).toBe(false);
  });
});

describe("request hosts", () => {
  // F-3: deployment URLs are app hosts on every region
  it.each<[string, Scenario, string]>([
    [
      "us production",
      { region: "us", env: { NEXT_PUBLIC_VERCEL_ENV: "production" } },
      "app.agentset.ai",
    ],
    [
      "us preview",
      { region: "us", env: { NEXT_PUBLIC_VERCEL_ENV: "preview" } },
      "staging.agentset.ai",
    ],
    ["us development", { region: "us", env: {} }, "localhost:3000"],
    [
      "eu production",
      {
        region: "eu",
        env: { NEXT_PUBLIC_VERCEL_ENV: "production", ...EU_HOSTNAMES },
      },
      "eu.agentset.ai",
    ],
  ])(
    "routes *.vercel.app as the app host (%s) on %s",
    async (_label, scenario, appHostname) => {
      const { constants, hosts } = await load(scenario);
      expect(constants.APP_HOSTNAMES.has(appHostname)).toBe(true);
      expect(hosts.hostKind(appHostname)).toBe("app");

      for (const host of [
        "app-git-branch.vercel.app",
        "APP-GIT-BRANCH.VERCEL.APP",
        "www.app-git-branch.vercel.app",
      ]) {
        expect(hosts.hostKind(host)).toBe("app");
        // path-mode hostings, as on the app host; no custom domain lookup
        expect(hosts.internalPathname(`https://${host}/a/docs/search`)).toBe(
          "/_hosting/s.docs/search",
        );
        expect(hosts.internalPathname(`https://${host}/some/path?q=1`)).toBe(
          "/some/path",
        );
      }
    },
  );

  it.each<[string, string]>([
    ["app.agentset.ai", "app.agentset.ai"],
    ["App.Agentset.AI", "app.agentset.ai"],
    ["www.App.Agentset.ai", "app.agentset.ai"],
    // lowercased before www. is stripped (R:SS §5.3a)
    ["WWW.App.Agentset.ai", "app.agentset.ai"],
    ["wwwx.docs.example.com", "wwwx.docs.example.com"],
    ["www-docs.example.com", "www-docs.example.com"],
    ["api.eu.agentset.ai", "api.eu.agentset.ai"],
    // ports stay: local hosts and their Domain.slug values carry them
    ["Acme.localhost:3000", "acme.localhost:3000"],
  ])("normalizes %s to %s", async (host, domain) => {
    const { constants, hosts } = await load({
      region: "us",
      env: { NEXT_PUBLIC_VERCEL_ENV: "production" },
    });

    if (constants.APP_HOSTNAMES.has(domain)) {
      expect(hosts.hostKind(host)).toBe("app");
    } else {
      expect(hosts.hostKind(host)).toBe("custom");
      // a custom domain's pages, looked up by the normalized host
      expect(hosts.internalPathname(`https://${host}/some/path?q=1`)).toBe(
        `/_hosting/d.${domain}/some/path`,
      );
    }
  });

  // F-3: the sitemap of a deployment URL lists the app host, like the host
  // routing (US listed the short domain before L3-01)
  it.each<[string, Scenario, string, string]>([
    [
      "us",
      { region: "us", env: { NEXT_PUBLIC_VERCEL_ENV: "production" } },
      "x.vercel.app",
      "https://app.agentset.ai",
    ],
    [
      "us preview",
      { region: "us", env: { NEXT_PUBLIC_VERCEL_ENV: "preview" } },
      "x.vercel.app",
      "https://staging.agentset.ai",
    ],
    [
      "eu",
      {
        region: "eu",
        env: { NEXT_PUBLIC_VERCEL_ENV: "production", ...EU_HOSTNAMES },
      },
      "x.vercel.app",
      "https://eu.agentset.ai",
    ],
    [
      "a custom domain",
      { region: "us", env: { NEXT_PUBLIC_VERCEL_ENV: "production" } },
      "docs.example.com",
      "https://docs.example.com",
    ],
  ])("builds the sitemap url on %s", async (_label, scenario, host, url) => {
    await load(scenario);
    const { Route } = await import("@/routes/sitemap[.]xml");

    const res = await callRoute(
      Route,
      new Request(`https://${host}/sitemap.xml`, { headers: { host } }),
    );
    expect(await res.text()).toContain(`<loc>${url}</loc>`);
  });
});
