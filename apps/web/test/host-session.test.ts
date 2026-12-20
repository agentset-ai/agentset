/**
 * The session lookup of Start page loads (lib/host-session.ts, used by the
 * app host's entry rules and the hosting pages) has three states, all
 * resolved in process: signed in, signed out (the cookie is deleted),
 * unknown (the cookie is kept and protected pages fail closed).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";
import { visit } from "./helpers/start-visit";

type Region = "us" | "eu";

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
};

const SESSION = {
  session: { id: "s_1", activeOrganizationId: null },
  user: { id: "user_1", email: "user@example.com" },
};

const SESSION_COOKIES = [
  "__Secure-better-auth.session_token",
  "better-auth.session_token",
  "__Secure-better-auth-session_token",
  "better-auth-session_token",
];

const HOSTING = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  allowedEmails: [],
  allowedEmailDomains: ["example.com"],
  namespaceId: "ns_1",
  namespace: { organization: { name: "Acme" } },
};

const fetchMock = vi.fn(() => Promise.reject(new Error("no fetch")));

const load = async (
  lookup: (headers: Headers, host: string) => Promise<unknown>,
  region: Region = "us",
  env: Record<string, unknown> = {},
) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
      ...env,
    },
  }));
  const loadSessionForHost = vi.fn(lookup);
  vi.doMock("@/lib/auth", () => ({ loadSessionForHost }));
  // the hosting, member and default organization lookups (Drizzle)
  vi.doMock("@agentset/db/client", () => ({
    drizzleDb: {
      query: {
        hosting: { findFirst: () => Promise.resolve(HOSTING) },
        member: { findFirst: () => Promise.resolve(undefined) },
        organization: { findFirst: () => Promise.resolve({ slug: "acme" }) },
      },
    },
  }));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);

  const { getHostSession } = await import("@/lib/host-session");
  return {
    // the lookup as the Start server modules make it
    lookup: (headers: Record<string, string>) => {
      const all = new Headers({
        host: "docs.example.com",
        cookie: "a=b",
        ...headers,
      });
      return getHostSession(loadSessionForHost, all, all.get("host"));
    },
    loadSessionForHost,
  };
};

afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const name of [
    "@/env.client",
    "@/env.server",
    "@/lib/auth",
    "@agentset/db/client",
  ]) {
    vi.doUnmock(name);
  }
});

describe("host session lookup", () => {
  it.each<[string, Region, Record<string, unknown>]>([
    ["us production", "us", {}],
    ["eu production", "eu", EU_HOSTNAMES],
    ["a preview", "us", { NEXT_PUBLIC_VERCEL_ENV: "preview" }],
  ])(
    "resolves in process on %s, for the request host",
    async (_label, region, env) => {
      const { loadSessionForHost } = await load(
        () => Promise.resolve(null),
        region,
        env,
      );

      // a protected hosting's page load
      const cookie = "__Secure-better-auth.session_token=t.s; a=b";
      await visit("https://docs.example.com/search", { cookie });

      expect(loadSessionForHost).toHaveBeenCalledTimes(1);
      const [headers, host] = loadSessionForHost.mock.calls[0]!;
      expect(host).toBe("docs.example.com");
      expect(headers.get("cookie")).toBe(cookie);
    },
  );

  it("passes the raw request host; session binding normalizes it", async () => {
    const { lookup, loadSessionForHost } = await load(() =>
      Promise.resolve(null),
    );

    await lookup({ host: "WWW.Docs.Example.com" });

    expect(loadSessionForHost.mock.calls[0]![1]).toBe("WWW.Docs.Example.com");
  });

  it("returns the session of the lookup", async () => {
    const { lookup } = await load(() => Promise.resolve(SESSION));

    expect(await lookup({})).toEqual({ state: "signed-in", session: SESSION });
  });

  it("is signed out when the lookup finds no session", async () => {
    const { lookup } = await load(() => Promise.resolve(null));

    expect(await lookup({})).toEqual({ state: "signed-out" });
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      "a failed lookup (database down)",
      () => Promise.reject(new Error("database unavailable")),
    ],
    [
      "an auth error",
      () =>
        Promise.reject(Object.assign(new Error("FORBIDDEN"), { status: 403 })),
    ],
    [
      "a lookup that throws",
      () => {
        throw new TypeError("Invalid URL");
      },
    ],
    ["a lookup without a result", () => Promise.resolve(undefined)],
    ["a result without a session", () => Promise.resolve({ user: {} })],
    ["a result without a user", () => Promise.resolve({ session: {} })],
  ])("knows nothing about the session on %s", async (_label, lookup) => {
    const loaded = await load(lookup);

    expect(await loaded.lookup({})).toEqual({ state: "unknown" });
  });

  it("knows nothing about the session of a request without a host", async () => {
    const { loadSessionForHost } = await load(() => Promise.resolve(SESSION));
    const { getHostSession } = await import("@/lib/host-session");

    for (const host of [null, undefined, ""]) {
      expect(
        await getHostSession(
          loadSessionForHost,
          new Headers({ cookie: "a=b" }),
          host,
        ),
      ).toEqual({ state: "unknown" });
    }
    expect(loadSessionForHost).not.toHaveBeenCalled();
  });
});

describe("deleting the session cookie", () => {
  it("expires every session cookie name better-auth reads", async () => {
    await load(() => Promise.resolve(null));

    const { setCookies } = await visit("https://app.agentset.ai/", {
      cookie: "__Secure-better-auth.session_token=t.s",
    });

    expect(setCookies.map((c) => c.split("=")[0])).toEqual(SESSION_COOKIES);
    for (const cookie of setCookies) {
      expect(cookie).toMatch(/^[^=]+=;/);
      expect(cookie).toMatch(/; Path=\/(;|$)/);
      expect(cookie).toMatch(/; Max-Age=0(;|$)/);
      expect(cookie).toMatch(/; Secure(;|$)/i);
      expect(cookie).toMatch(/; HttpOnly(;|$)/i);
      expect(cookie).toMatch(/; SameSite=lax(;|$)/i);
    }
  });
});

describe.each<[Region, string, Record<string, unknown>]>([
  ["us", "app.agentset.ai", {}],
  ["eu", "eu.agentset.ai", EU_HOSTNAMES],
])("page loads on %s", (region, appHost, env) => {
  // both names a stale browser may still carry
  const COOKIE =
    "__Secure-better-auth.session_token=t.s; better-auth.session_token=t.s";

  const clearedNames = (setCookies: string[]) =>
    setCookies.filter((c) => /Max-Age=0/i.test(c)).map((c) => c.split("=")[0]);

  it.each([
    [appHost, "/", "/login"],
    ["docs.example.com", "/", "/login"],
  ])(
    "signed out on %s%s: redirects to %s and deletes every cookie name",
    async (host, path, location) => {
      await load(() => Promise.resolve(null), region, env);

      const res = await visit(`https://${host}${path}`, { cookie: COOKIE });

      expect(res.status).toBe(307);
      expect(res.location).toBe(location);
      expect(clearedNames(res.setCookies)).toEqual(SESSION_COOKIES);
    },
  );

  it.each([
    [appHost, "/", "/login"],
    ["docs.example.com", "/", "/login"],
    ["docs.example.com", "/search", "/login"],
  ])(
    "unknown on %s%s: redirects to %s and keeps the cookies",
    async (host, path, location) => {
      await load(
        () => Promise.reject(new Error("database unavailable")),
        region,
        env,
      );

      const res = await visit(`https://${host}${path}`, { cookie: COOKIE });

      expect(res.status).toBe(307);
      expect(res.location).toBe(location);
      expect(res.setCookies).toEqual([]);
      expect(res.page).toBeNull();
    },
  );

  it("unknown on a protected /login: renders the login page, keeps the cookies", async () => {
    await load(
      () => Promise.reject(new Error("database unavailable")),
      region,
      env,
    );

    const res = await visit("https://docs.example.com/login", {
      cookie: COOKIE,
    });

    expect(res.status).toBe(200);
    expect(res.page).toBe("hosting:login");
    expect(res.setCookies).toEqual([]);
  });

  it("signed in on a protected custom domain: serves it, keeps the cookies", async () => {
    const { loadSessionForHost } = await load(
      () => Promise.resolve(SESSION),
      region,
      env,
    );

    const res = await visit("https://docs.example.com/search", {
      cookie: COOKIE,
    });

    expect(res.status).toBe(200);
    expect(res.page).toBe("hosting:page");
    expect(res.setCookies).toEqual([]);
    expect(loadSessionForHost.mock.calls[0]![1]).toBe("docs.example.com");
  });
});
