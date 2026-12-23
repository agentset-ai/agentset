/**
 * Page loads with a session cookie on Start (test/helpers/start-visit.ts):
 * a cookie that no longer resolves is deleted instead of bouncing between
 * `/` and `/login`; a failed lookup keeps it. The session lookups run in
 * process: nothing is fetched.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";
import { browse, visit } from "./helpers/start-visit";

type Region = "us" | "eu";

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
};

const SESSION = {
  session: { id: "ses_1", activeOrganizationId: null },
  user: { id: "user_1", email: "user@example.com" },
};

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

// `session` is what the session lookup resolves the cookie to; a function
// replaces the lookup
const load = (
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

  vi.doMock("@/lib/auth", () => ({
    loadSessionForHost: vi.fn(
      typeof session === "function" ? session : () => Promise.resolve(session),
    ),
  }));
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
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
};

const STALE = { "__Secure-better-auth.session_token": "token.signature" };

afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
  vi.doUnmock("@/lib/auth");
  vi.doUnmock("@agentset/db/client");
});

describe("a session cookie that no longer resolves", () => {
  it.each<[Region, string, Record<string, unknown>]>([
    ["us", "app.agentset.ai", {}],
    ["eu", "eu.agentset.ai", EU_HOSTNAMES],
  ])("lands on the login page on %s (%s)", async (region, host, env) => {
    load(region, null, env);

    for (const start of ["/", "/login"]) {
      const { hops, jar, res } = await browse(`https://${host}${start}`, STALE);

      expect(hops.at(-1)).toBe("/login");
      expect(res.page).toBe("app:/login");
      expect(jar).toEqual({});
    }
  });

  it("is expired with the attributes the browser needs", async () => {
    load("us", null);

    const res = await visit("https://app.agentset.ai/", {
      cookie: "__Secure-better-auth.session_token=token.signature",
    });

    const cleared = res.setCookies.find((c) =>
      c.startsWith("__Secure-better-auth.session_token="),
    );
    expect(cleared).toMatch(/Max-Age=0/i);
    expect(cleared).toMatch(/Path=\//i);
    expect(cleared).toMatch(/Secure/i);
  });

  it("lands on the login page of a protected custom domain", async () => {
    load("us", null);

    for (const start of ["/", "/login"]) {
      const { hops, jar, res } = await browse(
        `https://docs.example.com${start}`,
        STALE,
      );

      expect(hops.at(-1)).toBe("/login");
      expect(res.page).toBe("hosting:login");
      expect(jar).toEqual({});
    }
  });
});

describe("a valid session cookie", () => {
  it("opens the dashboard and keeps the cookie", async () => {
    load("us", SESSION);

    const { hops, jar, res } = await browse(
      "https://app.agentset.ai/login",
      STALE,
    );

    expect(hops).toEqual(["/login", "/", "/acme"]);
    expect(res.page).toBe("app:/acme");
    expect(jar).toEqual(STALE);
  });

  it("opens a protected custom domain and keeps the cookie", async () => {
    load("eu", SESSION, EU_HOSTNAMES);

    const { hops, jar, res } = await browse("https://docs.example.com/", STALE);

    expect(hops).toEqual(["/"]);
    expect(res.page).toBe("hosting:page");
    expect(jar).toEqual(STALE);
  });
});

describe("a failed session lookup", () => {
  it.each(["https://app.agentset.ai/", "https://docs.example.com/"])(
    "keeps the cookie on %s",
    async (url) => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      load("us", () => Promise.reject(new Error("database unavailable")));

      const res = await visit(url, {
        cookie: "__Secure-better-auth.session_token=token.signature",
      });

      expect(res.status).toBe(307);
      expect(res.location).toBe("/login");
      expect(res.setCookies).toEqual([]);
    },
  );
});

describe("no session cookie", () => {
  it("redirects to login without setting cookies", async () => {
    load("us", null);

    const res = await visit("https://docs.example.com/search");

    expect(res.status).toBe(307);
    expect(res.location).toBe("/login");
    expect(res.setCookies).toEqual([]);
  });
});
