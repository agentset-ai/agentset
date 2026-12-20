/**
 * The proxy's session lookup has three states (L3-01 runs it in process; the
 * cases are the ones the /api/middleware/session fetch had): signed in,
 * signed out (the cookie is deleted), unknown (the cookie is kept and
 * protected pages fail closed).
 */
import type { NextFetchEvent } from "next/server";
import { NextRequest, NextResponse } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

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
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);

  return {
    ...(await import("@/lib/middleware/get-session")),
    loadSessionForHost,
  };
};

const customDomainRequest = (headers: Record<string, string> = {}) =>
  new NextRequest("https://docs.example.com/chat", {
    headers: { host: "docs.example.com", cookie: "a=b", ...headers },
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const name of [
    "@/env.client",
    "@/env.server",
    "@/lib/auth",
    "@agentset/db/client",
    "@vercel/functions",
  ]) {
    vi.doUnmock(name);
  }
});

describe("middleware session lookup", () => {
  it.each<[string, Region, Record<string, unknown>]>([
    ["us production", "us", {}],
    ["eu production", "eu", EU_HOSTNAMES],
    ["a preview", "us", { NEXT_PUBLIC_VERCEL_ENV: "preview" }],
  ])(
    "resolves in process on %s, for the request host",
    async (_label, region, env) => {
      const { getMiddlewareSession, loadSessionForHost } = await load(
        () => Promise.resolve(null),
        region,
        env,
      );

      await getMiddlewareSession(customDomainRequest());

      expect(loadSessionForHost).toHaveBeenCalledTimes(1);
      const [headers, host] = loadSessionForHost.mock.calls[0]!;
      expect(host).toBe("docs.example.com");
      expect(headers.get("cookie")).toBe("a=b");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("passes the raw request host; session binding normalizes it", async () => {
    const { getMiddlewareSession, loadSessionForHost } = await load(() =>
      Promise.resolve(null),
    );

    await getMiddlewareSession(
      customDomainRequest({ host: "WWW.Docs.Example.com" }),
    );

    expect(loadSessionForHost.mock.calls[0]![1]).toBe("WWW.Docs.Example.com");
  });

  it("returns the session of the lookup", async () => {
    const { getMiddlewareSession } = await load(() => Promise.resolve(SESSION));

    expect(await getMiddlewareSession(customDomainRequest())).toEqual({
      state: "signed-in",
      session: SESSION,
    });
  });

  it("is signed out when the lookup finds no session", async () => {
    const { getMiddlewareSession } = await load(() => Promise.resolve(null));

    expect(await getMiddlewareSession(customDomainRequest())).toEqual({
      state: "signed-out",
    });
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
    const { getMiddlewareSession } = await load(lookup);

    expect(await getMiddlewareSession(customDomainRequest())).toEqual({
      state: "unknown",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("knows nothing about the session of a request without a host", async () => {
    const { getMiddlewareSession, loadSessionForHost } = await load(() =>
      Promise.resolve(SESSION),
    );
    const req = customDomainRequest();
    req.headers.delete("host");

    expect(await getMiddlewareSession(req)).toEqual({ state: "unknown" });
    expect(loadSessionForHost).not.toHaveBeenCalled();
  });
});

describe("deleteSessionCookie", () => {
  it("expires every session cookie name better-auth reads", async () => {
    const { deleteSessionCookie } = await load(() => Promise.resolve(null));

    const res = deleteSessionCookie(NextResponse.next());

    const cleared = res.headers.getSetCookie();
    expect(cleared.map((c) => c.split("=")[0])).toEqual(SESSION_COOKIES);
    for (const cookie of cleared) {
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
])("the proxy on %s", (region, appHost, env) => {
  const HOSTING = {
    id: "hosting_1",
    slug: "docs",
    protected: true,
    allowedEmails: [],
    allowedEmailDomains: ["example.com"],
    namespaceId: "ns_1",
  };

  const loadProxy = async (lookup: () => Promise<unknown>) => {
    const loaded = await load(lookup, region, env);
    vi.doMock("@vercel/functions", () => ({
      getCache: () => ({
        get: () => Promise.resolve(undefined),
        set: () => Promise.resolve(),
      }),
    }));
    vi.doMock("@agentset/db/client", () => ({
      db: {
        hosting: {
          findFirst: () => Promise.resolve(HOSTING),
          findUnique: () => Promise.resolve(HOSTING),
        },
        user: { findUnique: () => Promise.resolve(SESSION.user) },
        member: { findFirst: () => Promise.resolve(null) },
        organization: { findFirst: () => Promise.resolve({ slug: "acme" }) },
      },
    }));
    const { proxy } = await import("@/proxy");

    return {
      ...loaded,
      visit: (host: string, path: string) =>
        proxy(
          new NextRequest(`https://${host}${path}`, {
            headers: {
              host,
              // both names a stale browser may still carry
              cookie:
                "__Secure-better-auth.session_token=t.s; better-auth.session_token=t.s",
            },
          }),
          { waitUntil: vi.fn() } as unknown as NextFetchEvent,
        ),
    };
  };

  const clearedNames = (res: Response) =>
    res.headers
      .getSetCookie()
      .filter((c) => /Max-Age=0/i.test(c))
      .map((c) => c.split("=")[0]);

  it.each([
    [appHost, "/", "/login"],
    ["docs.example.com", "/", "/login"],
  ])(
    "signed out on %s%s: redirects to %s and deletes both cookie names",
    async (host, path, location) => {
      const { visit } = await loadProxy(() => Promise.resolve(null));

      const res = await visit(host, path);

      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname).toBe(location);
      expect(clearedNames(res)).toEqual(SESSION_COOKIES);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    [appHost, "/", "/login"],
    ["docs.example.com", "/", "/login"],
    ["docs.example.com", "/chat", "/login"],
  ])(
    "unknown on %s%s: redirects to %s and keeps the cookies",
    async (host, path, location) => {
      const { visit } = await loadProxy(() =>
        Promise.reject(new Error("database unavailable")),
      );

      const res = await visit(host, path);

      expect(res.status).toBe(307);
      expect(new URL(res.headers.get("location")!).pathname).toBe(location);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("unknown on a protected /login: renders the login page, keeps the cookies", async () => {
    const { visit } = await loadProxy(() =>
      Promise.reject(new Error("database unavailable")),
    );

    const res = await visit("docs.example.com", "/login");

    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe(
      "/hosting_1/login",
    );
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("signed in on a protected custom domain: serves it, keeps the cookies", async () => {
    const { visit, loadSessionForHost } = await loadProxy(() =>
      Promise.resolve(SESSION),
    );

    const res = await visit("docs.example.com", "/chat");

    expect(new URL(res.headers.get("x-middleware-rewrite")!).pathname).toBe(
      "/hosting_1/chat",
    );
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(loadSessionForHost.mock.calls[0]![1]).toBe("docs.example.com");
  });
});
