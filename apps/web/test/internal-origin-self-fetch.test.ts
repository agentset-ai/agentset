import type { NextFetchEvent } from "next/server";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

type Region = "us" | "eu";

const INTERNAL_SECRET = "internal-middleware-secret-0123456789abcdef";
const AUTH_SECRET = "better-auth-secret-0123456789abcdefghijkl";

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
};

const mockEnv = (region: Region, env: Record<string, unknown> = {}) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
      BETTER_AUTH_SECRET: AUTH_SECRET,
      INTERNAL_MIDDLEWARE_SECRET: INTERNAL_SECRET,
      ...env,
    },
  }));
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const path of [
    "@/env.client",
    "@/env.server",
    "@vercel/functions",
    "better-auth/cookies",
    "@/lib/middleware/get-session",
    "@/lib/auth",
    "@agentset/db/client",
    "@agentset/emails/env",
    "@agentset/engine/env",
    "@agentset/storage/env",
    "@agentset/stripe/env",
  ]) {
    vi.doUnmock(path);
  }
});

const customDomainRequest = (path = "/chat") =>
  new NextRequest(`https://docs.example.com${path}`, {
    headers: { host: "docs.example.com", cookie: "a=b" },
  });

describe("internal middleware url", () => {
  it.each<[string, Region, Record<string, unknown>, string]>([
    ["us production", "us", {}, "https://app.agentset.ai"],
    ["eu production", "eu", EU_HOSTNAMES, "https://eu.agentset.ai"],
    [
      "a preview deployment",
      "us",
      { NEXT_PUBLIC_VERCEL_ENV: "preview", VERCEL_URL: "web-abc.vercel.app" },
      "https://web-abc.vercel.app",
    ],
    [
      "local development",
      "us",
      { NEXT_PUBLIC_VERCEL_ENV: "development" },
      "http://localhost:3000",
    ],
    [
      "local development on a custom port",
      "us",
      { NEXT_PUBLIC_VERCEL_ENV: "development", PORT: "4000" },
      "http://localhost:4000",
    ],
  ])("uses a fixed origin on %s", async (_label, region, env, origin) => {
    mockEnv(region, env);
    const { getInternalMiddlewareUrl } =
      await import("@/lib/middleware/internal-api");

    expect(getInternalMiddlewareUrl("/api/middleware/hosting?x=1")).toBe(
      `${origin}/api/middleware/hosting?x=1`,
    );
  });

  it("sends the internal secret and never the auth secret", async () => {
    mockEnv("us");
    const { getInternalMiddlewareHeaders, INTERNAL_MIDDLEWARE_SECRET_HEADER } =
      await import("@/lib/middleware/internal-api");

    const headers = getInternalMiddlewareHeaders(customDomainRequest());

    expect(headers[INTERNAL_MIDDLEWARE_SECRET_HEADER]).toBe(INTERNAL_SECRET);
    expect(Object.values(headers)).not.toContain(AUTH_SECRET);
    expect(headers).not.toHaveProperty("x-vercel-protection-bypass");
  });

  it.each<[string, Record<string, unknown>, string | undefined]>([
    [
      "a preview with a bypass secret",
      {
        NEXT_PUBLIC_VERCEL_ENV: "preview",
        VERCEL_URL: "web-abc.vercel.app",
        VERCEL_AUTOMATION_BYPASS_SECRET: "bypass",
      },
      "bypass",
    ],
    [
      "a preview without a bypass secret",
      { NEXT_PUBLIC_VERCEL_ENV: "preview", VERCEL_URL: "web-abc.vercel.app" },
      undefined,
    ],
    [
      "production",
      {
        VERCEL_AUTOMATION_BYPASS_SECRET: "bypass",
        VERCEL_URL: "web.vercel.app",
      },
      undefined,
    ],
  ])("sets the protection bypass on %s", async (_label, env, expected) => {
    mockEnv("us", env);
    const { getInternalMiddlewareHeaders } =
      await import("@/lib/middleware/internal-api");

    const headers: Record<string, string> = getInternalMiddlewareHeaders(
      customDomainRequest(),
    );

    expect(headers["x-vercel-protection-bypass"]).toBe(expected);
  });
});

describe("hosting middleware on a custom domain", () => {
  it.each<[Region, Record<string, unknown>, string]>([
    ["us", {}, "https://app.agentset.ai"],
    ["eu", EU_HOSTNAMES, "https://eu.agentset.ai"],
  ])(
    "calls the app origin on %s, not the request host",
    async (region, env, origin) => {
      mockEnv(region, env);
      vi.doMock("@vercel/functions", () => ({
        getCache: () => ({
          get: () => Promise.resolve(undefined),
          set: () => Promise.resolve(),
        }),
      }));
      vi.doMock("better-auth/cookies", () => ({
        getSessionCookie: () => undefined,
      }));

      const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
        Promise.resolve(
          Response.json({
            hosting: {
              id: "hosting_1",
              slug: "docs",
              protected: false,
              namespaceId: "ns_1",
            },
          }),
        ),
      );
      vi.stubGlobal("fetch", fetchMock);

      const { default: HostingMiddleware } =
        await import("@/lib/middleware/hosting");
      await HostingMiddleware(customDomainRequest(), {
        waitUntil: vi.fn(),
      } as unknown as NextFetchEvent);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(new URL(url).origin).toBe(origin);
      expect(JSON.stringify(init?.headers)).not.toContain(AUTH_SECRET);
    },
  );
});

describe("middleware session fetch", () => {
  it.each<
    [string, Region, Record<string, unknown>, string, string | undefined]
  >([
    ["us production", "us", {}, "https://app.agentset.ai", undefined],
    ["eu production", "eu", EU_HOSTNAMES, "https://eu.agentset.ai", undefined],
    [
      "a protected preview",
      "us",
      {
        NEXT_PUBLIC_VERCEL_ENV: "preview",
        VERCEL_URL: "web-abc.vercel.app",
        VERCEL_AUTOMATION_BYPASS_SECRET: "bypass",
      },
      "https://web-abc.vercel.app",
      "bypass",
    ],
  ])(
    "calls the app origin on %s, not the request host",
    async (_label, region, env, origin, bypass) => {
      mockEnv(region, env);
      const fetchMock = vi.fn((_url: string, _init?: RequestInit) =>
        Promise.resolve(Response.json({ session: null })),
      );
      vi.stubGlobal("fetch", fetchMock);

      const { getMiddlewareSession } =
        await import("@/lib/middleware/get-session");
      await getMiddlewareSession(customDomainRequest());

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe(
        `${origin}/api/middleware/session?host=docs.example.com`,
      );

      const headers = init?.headers as Record<string, string>;
      expect(headers.cookie).toBe("a=b");
      expect(headers["x-vercel-protection-bypass"]).toBe(bypass);
      expect(headers["x-agentset-middleware-secret"]).toBe(INTERNAL_SECRET);
      expect(Object.values(headers)).not.toContain(AUTH_SECRET);
    },
  );

  it("returns the session from the route", async () => {
    mockEnv("us");
    const session = { session: { id: "s_1" }, user: { id: "user_1" } };
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({ session }))),
    );

    const { getMiddlewareSession } =
      await import("@/lib/middleware/get-session");

    expect(await getMiddlewareSession(customDomainRequest())).toEqual({
      state: "signed-in",
      session,
    });
  });

  it("is signed out when the route finds no session", async () => {
    mockEnv("us");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(Response.json({ session: null }))),
    );

    const { getMiddlewareSession } =
      await import("@/lib/middleware/get-session");

    expect(await getMiddlewareSession(customDomainRequest())).toEqual({
      state: "signed-out",
    });
  });

  it.each<[string, () => Promise<Response>]>([
    [
      "an error status",
      () => Promise.resolve(Response.json({ message: "x" }, { status: 500 })),
    ],
    [
      "a missing route",
      () => Promise.resolve(new Response("Not found", { status: 404 })),
    ],
    ["a non-json body", () => Promise.resolve(new Response("<html>"))],
    ["a body without a session", () => Promise.resolve(Response.json({}))],
    ["a failed fetch", () => Promise.reject(new TypeError("fetch failed"))],
  ])("knows nothing about the session on %s", async (_label, respond) => {
    mockEnv("us");
    vi.stubGlobal("fetch", vi.fn(respond));

    const { getMiddlewareSession } =
      await import("@/lib/middleware/get-session");

    expect(await getMiddlewareSession(customDomainRequest())).toEqual({
      state: "unknown",
    });
  });
});

describe("internal middleware request check", () => {
  const load = async (env: Record<string, unknown> = {}) => {
    mockEnv("us", env);
    const { isInternalMiddlewareRequest } = await import("@/lib/internal-api");
    return (secret?: string) =>
      isInternalMiddlewareRequest(
        new Request("https://app.agentset.ai/api/middleware/hosting", {
          headers: secret ? { "x-agentset-middleware-secret": secret } : {},
        }),
      );
  };

  it("accepts the internal secret", async () => {
    const check = await load();

    expect(check(INTERNAL_SECRET)).toBe(true);
  });

  it.each<[string, string | undefined]>([
    ["the auth secret", AUTH_SECRET],
    ["no header", undefined],
    ["a shorter value", INTERNAL_SECRET.slice(1)],
    ["a same-length value", `${INTERNAL_SECRET.slice(0, -1)}x`],
    // same string length, more bytes
    ["a non-ascii value", `${INTERNAL_SECRET.slice(0, -1)}\u00e9`],
  ])("rejects %s", async (_label, secret) => {
    const check = await load();

    expect(check(secret)).toBe(false);
  });

  it("rejects everything when the internal secret is not configured", async () => {
    const check = await load({ INTERNAL_MIDDLEWARE_SECRET: undefined });

    expect(check(AUTH_SECRET)).toBe(false);
    expect(check("undefined")).toBe(false);
  });
});

describe("internal middleware routes", () => {
  it.each([
    "hosting?mode=slug&value=docs",
    "hosting/member?userId=user_1&namespaceId=ns_1",
    "hosting/access?hostingId=hosting_1&userId=user_1",
    "default-org?userId=user_1",
    "session?host=docs.example.com",
  ])("reject the auth secret on %s", async (route) => {
    mockEnv("us");
    const db = new Proxy(
      {},
      {
        get: () => new Proxy({}, { get: () => vi.fn() }),
      },
    );
    vi.doMock("@agentset/db/client", () => ({ db }));
    const loadSessionForHost = vi.fn();
    vi.doMock("@/lib/auth", () => ({ loadSessionForHost }));

    const path = route.split("?")[0]!;
    const modules = {
      hosting: () =>
        import("@/app/api/(internal-api)/middleware/hosting/route"),
      "hosting/member": () =>
        import("@/app/api/(internal-api)/middleware/hosting/member/route"),
      "hosting/access": () =>
        import("@/app/api/(internal-api)/middleware/hosting/access/route"),
      "default-org": () =>
        import("@/app/api/(internal-api)/middleware/default-org/route"),
      session: () =>
        import("@/app/api/(internal-api)/middleware/session/route"),
    } as const;
    const { GET } = await modules[path as keyof typeof modules]();

    const res = await GET(
      new NextRequest(`https://app.agentset.ai/api/middleware/${route}`, {
        headers: { "x-agentset-middleware-secret": AUTH_SECRET },
      }),
    );

    expect(res.status).toBe(401);
    expect(loadSessionForHost).not.toHaveBeenCalled();
  });
});

describe("default organization route", () => {
  const load = async (
    orgs: { id: string; slug: string; members: string[] }[],
  ) => {
    mockEnv("us");
    const findFirst = vi.fn(
      ({
        where,
      }: {
        where: { id?: string; members: { some: { userId: string } } };
      }) =>
        Promise.resolve(
          orgs.find(
            (org) =>
              (!where.id || org.id === where.id) &&
              org.members.includes(where.members.some.userId),
          ) ?? null,
        ),
    );
    vi.doMock("@agentset/db/client", () => ({
      db: { organization: { findFirst } },
    }));

    const { GET } =
      await import("@/app/api/(internal-api)/middleware/default-org/route");

    return async (query: string) => {
      const res = await GET(
        new NextRequest(
          `https://app.agentset.ai/api/middleware/default-org?${query}`,
          { headers: { "x-agentset-middleware-secret": INTERNAL_SECRET } },
        ),
      );
      return (await res.json()) as { slug: string | null };
    };
  };

  const ORGS = [
    { id: "org_a", slug: "a", members: ["user_1"] },
    { id: "org_b", slug: "b", members: ["user_2"] },
  ];

  it("returns the active organization of a member", async () => {
    const call = await load([
      ...ORGS,
      { id: "org_c", slug: "c", members: ["user_1"] },
    ]);

    expect(await call("userId=user_1&activeOrganizationId=org_c")).toEqual({
      slug: "c",
    });
  });

  it("falls back to an organization of the user when not a member of the active one", async () => {
    const call = await load(ORGS);

    expect(await call("userId=user_1&activeOrganizationId=org_b")).toEqual({
      slug: "a",
    });
  });

  it("returns null when the user has no organization", async () => {
    const call = await load(ORGS);

    expect(await call("userId=user_3&activeOrganizationId=org_b")).toEqual({
      slug: null,
    });
  });
});

describe("internal middleware secret env", () => {
  const WEB_ENV = {
    NODE_ENV: "development",
    SKIP_ENV_VALIDATION: undefined,
    NEXT_PUBLIC_DEPLOYMENT_REGION: "us",
    NEXT_PUBLIC_VERCEL_ENV: undefined,
    DATABASE_URL: "postgresql://postgres:password@localhost:5432/agentset",
    BETTER_AUTH_SECRET: AUTH_SECRET,
    BETTER_AUTH_URL: "http://localhost:3000",
    INTERNAL_MIDDLEWARE_SECRET: INTERNAL_SECRET,
    GITHUB_CLIENT_ID: "github-id",
    GITHUB_CLIENT_SECRET: "github-secret",
    REDIS_URL: "https://redis.example.com",
    REDIS_TOKEN: "redis-token",
    STRIPE_WEBHOOK_SECRET: "whsec_123",
    TRIGGER_SECRET_KEY: "tr_dev_123",
    VERCEL_PROJECT_ID: "prj_123",
    VERCEL_TEAM_ID: "team_123",
    VERCEL_API_TOKEN: "vercel-token",
  };

  const loadEnv = (overrides: Record<string, string | undefined>) => {
    vi.resetModules();
    for (const [name, value] of Object.entries({ ...WEB_ENV, ...overrides })) {
      vi.stubEnv(name, value);
    }
    for (const path of [
      "@agentset/emails/env",
      "@agentset/engine/env",
      "@agentset/storage/env",
      "@agentset/stripe/env",
    ]) {
      vi.doMock(path, () => ({ env: {} }));
    }
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    return import("@/env.server");
  };

  it("loads with a dedicated secret", async () => {
    const { env } = await loadEnv({});

    expect(env.INTERNAL_MIDDLEWARE_SECRET).toBe(INTERNAL_SECRET);
  });

  it.each<[string, string | undefined]>([
    ["missing", undefined],
    ["empty", ""],
    ["too short", "short-secret"],
    ["the auth secret", AUTH_SECRET],
  ])("fails when the secret is %s", async (_label, value) => {
    await expect(
      loadEnv({ INTERNAL_MIDDLEWARE_SECRET: value }),
    ).rejects.toThrow();
  });
});
