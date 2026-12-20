import type { NextFetchEvent } from "next/server";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

type Region = "us" | "eu";

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
};

const SESSION = {
  session: { id: "ses_1", activeOrganizationId: null },
  user: { id: "user_1", email: "user@example.com" },
};

const event = { waitUntil: vi.fn() } as unknown as NextFetchEvent;

const HOSTING = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  allowedEmails: [],
  allowedEmailDomains: ["example.com"],
  namespaceId: "ns_1",
};

// the host services run in process: the proxy may not fetch anything
const fetchMock = vi.fn(() => Promise.reject(new Error("no fetch")));

// `session` is what the session lookup resolves the cookie to; a function
// replaces the lookup
const load = async (
  region: Region,
  session: typeof SESSION | null | (() => Promise<unknown>),
  env: Record<string, unknown> = {},
) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
      BETTER_AUTH_SECRET: "better-auth-secret-0123456789abcdefghijkl",
      ...env,
    },
  }));
  vi.doMock("@vercel/functions", () => ({
    getCache: () => ({
      get: () => Promise.resolve(undefined),
      set: () => Promise.resolve(),
    }),
  }));

  vi.doMock("@/lib/auth", () => ({
    loadSessionForHost: vi.fn(
      typeof session === "function" ? session : () => Promise.resolve(session),
    ),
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
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);

  const { proxy } = await import("@/proxy");
  return proxy;
};

// a browser: follows redirects, applies Set-Cookie, stops on anything else
const browse = async (
  proxy: Awaited<ReturnType<typeof load>>,
  start: string,
  cookies: Record<string, string>,
) => {
  const jar = { ...cookies };
  const hops: string[] = [];
  let url = start;

  for (let i = 0; i < 10; i++) {
    const { host, pathname, search } = new URL(url);
    hops.push(pathname + search);
    const cookie = Object.entries(jar)
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
    const res = await proxy(
      new NextRequest(url, { headers: { host, ...(cookie && { cookie }) } }),
      event,
    );

    for (const c of res.cookies.getAll()) {
      if (c.value === "" || c.maxAge === 0) delete jar[c.name];
      else jar[c.name] = c.value;
    }

    expect(fetchMock).not.toHaveBeenCalled();
    const location = res.headers.get("location");
    if (res.status < 300 || res.status >= 400 || !location) {
      return { hops, jar, res };
    }
    url = new URL(location, url).toString();
  }
  throw new Error(`redirect loop: ${hops.join(" -> ")}`);
};

const STALE = { "__Secure-better-auth.session_token": "token.signature" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
  vi.doUnmock("@vercel/functions");
  vi.doUnmock("@/lib/auth");
  vi.doUnmock("@agentset/db/client");
});

describe("a session cookie that no longer resolves", () => {
  it.each<[Region, string, Record<string, unknown>]>([
    ["us", "app.agentset.ai", {}],
    ["eu", "eu.agentset.ai", EU_HOSTNAMES],
  ])("lands on the login page on %s (%s)", async (region, host, env) => {
    const proxy = await load(region, null, env);

    for (const start of ["/", "/login"]) {
      const { hops, jar, res } = await browse(
        proxy,
        `https://${host}${start}`,
        STALE,
      );

      expect(hops.at(-1)).toBe("/login");
      expect(res.headers.get("x-middleware-rewrite")).toContain("/login");
      expect(jar).toEqual({});
    }
  });

  it("is expired with the attributes the browser needs", async () => {
    const proxy = await load("us", null);

    const res = await proxy(
      new NextRequest("https://app.agentset.ai/", {
        headers: {
          host: "app.agentset.ai",
          cookie: "__Secure-better-auth.session_token=token.signature",
        },
      }),
      event,
    );

    const cleared = res.headers
      .getSetCookie()
      .find((c) => c.startsWith("__Secure-better-auth.session_token="));
    expect(cleared).toMatch(/Max-Age=0/i);
    expect(cleared).toMatch(/Path=\//i);
    expect(cleared).toMatch(/Secure/i);
  });

  it("lands on the login page of a protected custom domain", async () => {
    const proxy = await load("us", null);

    for (const start of ["/", "/login"]) {
      const { hops, jar, res } = await browse(
        proxy,
        `https://docs.example.com${start}`,
        STALE,
      );

      expect(hops.at(-1)).toBe("/login");
      expect(res.headers.get("x-middleware-rewrite")).toContain(
        "/hosting_1/login",
      );
      expect(jar).toEqual({});
    }
  });
});

describe("a valid session cookie", () => {
  it("opens the dashboard and keeps the cookie", async () => {
    const proxy = await load("us", SESSION);

    const { hops, jar } = await browse(
      proxy,
      "https://app.agentset.ai/login",
      STALE,
    );

    expect(hops).toEqual(["/login", "/", "/acme"]);
    expect(jar).toEqual(STALE);
  });

  it("opens a protected custom domain and keeps the cookie", async () => {
    const proxy = await load("eu", SESSION, EU_HOSTNAMES);

    const { hops, jar, res } = await browse(
      proxy,
      "https://docs.example.com/",
      STALE,
    );

    expect(hops).toEqual(["/"]);
    expect(res.headers.get("x-middleware-rewrite")).toContain("/hosting_1/");
    expect(jar).toEqual(STALE);
  });
});

describe("a failed session lookup", () => {
  it.each(["https://app.agentset.ai/", "https://docs.example.com/"])(
    "keeps the cookie on %s",
    async (url) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const proxy = await load("us", () =>
        Promise.reject(new Error("database unavailable")),
      );

      const res = await proxy(
        new NextRequest(url, {
          headers: {
            host: new URL(url).host,
            cookie: "__Secure-better-auth.session_token=token.signature",
          },
        }),
        event,
      );

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(`${new URL(url).origin}/login`);
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe("no session cookie", () => {
  it("redirects to login without setting cookies", async () => {
    const proxy = await load("us", null);

    const res = await proxy(
      new NextRequest("https://docs.example.com/chat", {
        headers: { host: "docs.example.com" },
      }),
      event,
    );

    expect(res.status).toBe(307);
    expect(res.headers.getSetCookie()).toEqual([]);
  });
});
