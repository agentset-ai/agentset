import type * as BetterAuth from "better-auth";
import type { BetterAuthPlugin } from "better-auth";
import type { NextFetchEvent } from "next/server";
import type * as NextServer from "next/server";
import { NextRequest } from "next/server";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

type Region = "us" | "eu";

const AUTH_SECRET = "better-auth-secret-0123456789abcdefghijkl";
const INTERNAL_SECRET = "internal-middleware-secret-0123456789abcdef";
const COOKIE = "__Secure-better-auth.session_token";
const EMAIL = "user@example.com";
const HOSTING_HOST = "docs.example.com";

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
};

const REGIONS: [Region, string, Record<string, unknown>][] = [
  ["us", "app.agentset.ai", {}],
  ["eu", "eu.agentset.ai", EU_HOSTNAMES],
];

// hosts other than the one a custom domain session was created on
const OTHER_HOSTS = ["app.agentset.ai", "eu.agentset.ai", "other.example.com"];

type Row = Record<string, unknown>;
type Store = Record<
  | "user"
  | "session"
  | "account"
  | "verification"
  | "organization"
  | "member"
  | "invitation",
  Row[]
>;

type SessionResult = {
  session: { host?: string | null; token: string };
  user: { email: string };
} | null;

const mockEnv = (region: Region, env: Record<string, unknown>) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  vi.stubEnv("BETTER_AUTH_URL", "https://app.agentset.ai");
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: AUTH_SECRET,
      BETTER_AUTH_URL: "https://app.agentset.ai",
      INTERNAL_MIDDLEWARE_SECRET: INTERNAL_SECRET,
      GITHUB_CLIENT_ID: "github-id",
      GITHUB_CLIENT_SECRET: "github-secret",
      ...env,
    },
  }));
};

// models this app queries itself; better-auth uses the memory store
const fakeDb = () =>
  new Proxy(
    {},
    {
      get: () => ({
        findFirst: () => Promise.resolve(null),
      }),
    },
  );

const load = async (region: Region, env: Record<string, unknown> = {}) => {
  mockEnv(region, env);

  const store: Store = {
    user: [],
    session: [],
    account: [],
    verification: [],
    organization: [],
    member: [],
    invitation: [],
  };
  vi.doMock("better-auth/adapters/prisma", () => ({
    prismaAdapter: () => memoryAdapter(store),
  }));
  vi.doMock("@agentset/db/client", () => ({ db: fakeDb() }));
  vi.doMock("@agentset/api/services/api-key/create", () => ({
    createApiKey: vi.fn(),
  }));
  // welcome emails are sent after the response
  vi.doMock("next/server", async (importOriginal) => ({
    ...(await importOriginal<typeof NextServer>()),
    after: vi.fn(),
  }));

  const OTPEmail = vi.fn((_: { code: string; email: string }) => null);
  vi.doMock("@agentset/emails", () => ({
    sendEmail: vi.fn(() => Promise.resolve()),
    LoginEmail: () => null,
    OTPEmail,
    InviteUserEmail: () => null,
    WelcomeEmail: () => null,
  }));

  const route = await import("@/app/api/(internal-api)/auth/[...all]/route");
  const lib = await import("@/lib/auth");

  const call = (
    host: string,
    path: string,
    {
      method = "GET",
      cookie,
      body,
    }: { method?: "GET" | "POST"; cookie?: string; body?: object } = {},
  ) =>
    route[method](
      new NextRequest(`https://${host}/api/auth${path}`, {
        method,
        headers: {
          host,
          origin: `https://${host}`,
          ...(cookie ? { cookie } : {}),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );

  const getSession = async (host: string, cookie: string) => {
    const res = await call(host, "/get-session", { cookie });
    expect(res.status).toBe(200);
    return (await res.json()) as SessionResult;
  };

  // email code sign-in, the only method on custom domains
  const signIn = async (host: string) => {
    await call(host, "/email-otp/send-verification-otp", {
      method: "POST",
      body: { email: EMAIL, type: "sign-in" },
    });
    const { code } = OTPEmail.mock.calls.at(-1)![0];

    const res = await call(host, "/sign-in/email-otp", {
      method: "POST",
      body: { email: EMAIL, otp: code },
    });
    expect(res.status).toBe(200);

    const cookie = res.headers
      .getSetCookie()
      .map((value) => value.split(";")[0]!)
      .find((value) => value.startsWith(`${COOKIE}=`));
    expect(cookie).toBeDefined();
    return cookie!;
  };

  const headersFor = (host: string, cookie: string) =>
    new Headers({ host, cookie });

  return { store, call, getSession, signIn, headersFor, lib };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const path of [
    "@/env.client",
    "@/env.server",
    "better-auth",
    "better-auth/adapters/prisma",
    "@agentset/db/client",
    "@agentset/api/services/api-key/create",
    "@agentset/emails",
    "@agentset/engine/errors",
    "@vercel/functions",
    "next/server",
  ]) {
    vi.doUnmock(path);
  }
});

const hosting = (domain: string | null) => ({
  protected: true,
  allowedEmails: [EMAIL],
  allowedEmailDomains: [],
  namespace: { id: "ns_1" },
  domain: domain ? { slug: domain } : null,
});

const hostedRequest = (host: string, cookie: string) =>
  new NextRequest(`https://${host}/api/hosting-chat?namespaceId=ns_1`, {
    method: "POST",
    headers: { host, cookie },
  });

describe.each(REGIONS)(
  "a session created on a custom domain (%s)",
  (region, appHost, env) => {
    it("is stored with its host and works for get-session there", async () => {
      const { store, signIn, getSession } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);

      expect(store.session).toHaveLength(1);
      expect(store.session[0]!.host).toBe(HOSTING_HOST);

      const session = await getSession(HOSTING_HOST, cookie);
      expect(session?.user.email).toBe(EMAIL);
      expect(session?.session.host).toBe(HOSTING_HOST);
    });

    it.each(OTHER_HOSTS)(
      "gets no session from get-session on %s",
      async (host) => {
        const { signIn, getSession } = await load(region, env);
        const cookie = await signIn(HOSTING_HOST);

        expect(await getSession(host, cookie)).toBeNull();
      },
    );

    it.each([...OTHER_HOSTS, HOSTING_HOST])(
      "is refused by list-sessions on %s",
      async (host) => {
        const { signIn, call } = await load(region, env);
        const cookie = await signIn(HOSTING_HOST);

        const res = await call(host, "/list-sessions", { cookie });
        expect(res.status).toBe(401);
      },
    );

    it.each([appHost, HOSTING_HOST])(
      "is refused by account and organization endpoints on %s",
      async (host) => {
        const { signIn, call, store } = await load(region, env);
        const cookie = await signIn(HOSTING_HOST);

        const update = await call(host, "/update-user", {
          method: "POST",
          cookie,
          body: { name: "Changed" },
        });
        expect(update.status).toBe(401);
        expect(store.user[0]!.name).not.toBe("Changed");

        const orgs = await call(host, "/organization/list", { cookie });
        expect(orgs.status).toBe(401);

        const revoke = await call(host, "/revoke-sessions", {
          method: "POST",
          cookie,
        });
        expect(revoke.status).toBe(401);
        expect(store.session).toHaveLength(1);
      },
    );

    it("signs out on its own host", async () => {
      const { signIn, call, store } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);

      const res = await call(HOSTING_HOST, "/sign-out", {
        method: "POST",
        cookie,
      });
      expect(res.status).toBe(200);
      expect(store.session).toHaveLength(0);
    });

    it("can't sign out on another host", async () => {
      const { signIn, call, store } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);

      await call(appHost, "/sign-out", { method: "POST", cookie });
      expect(store.session).toHaveLength(1);
    });

    it.each<[string, (bound: string) => string]>([
      ["after another cookie", (bound) => `a=1; ${bound}`],
      ["before another cookie", (bound) => `${bound}; a=1`],
      ["after a malformed pair", (bound) => `junk; ${bound}`],
      ["twice", (bound) => `${bound}; ${bound}`],
      ["with spaces around the name", (bound) => bound.replace("=", " = ")],
    ])(
      "gets no session on the app host when sent %s",
      async (_label, header) => {
        const { signIn, getSession } = await load(region, env);
        const cookie = await signIn(HOSTING_HOST);

        expect(await getSession(appHost, header(cookie))).toBeNull();
      },
    );

    it("is rejected by the app session helper on every host", async () => {
      const { signIn, headersFor, lib } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);

      for (const host of [appHost, HOSTING_HOST, "other.example.com"]) {
        expect(await lib.getAppSession(headersFor(host, cookie))).toBeNull();
        expect(await lib.getSession(headersFor(host, cookie))).toBeNull();
      }
    });

    it("resolves for its own host only", async () => {
      const { signIn, headersFor, lib } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);
      const headers = headersFor(HOSTING_HOST, cookie);

      const own = await lib.getSessionForHost(headers, HOSTING_HOST);
      expect(own?.user.email).toBe(EMAIL);

      for (const host of [...OTHER_HOSTS, null]) {
        expect(await lib.getSessionForHost(headers, host)).toBeNull();
      }
    });

    it("opens the hosting served on its host only", async () => {
      const { signIn } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);
      const { hostingAuth } = await import("@/lib/api/hosting-auth");

      await expect(
        hostingAuth(hostedRequest(HOSTING_HOST, cookie), hosting(HOSTING_HOST)),
      ).resolves.toBe(true);

      // another hosting's API, called from this host
      await expect(
        hostingAuth(
          hostedRequest(HOSTING_HOST, cookie),
          hosting("other.example.com"),
        ),
      ).rejects.toMatchObject({ code: "unauthorized" });
      await expect(
        hostingAuth(hostedRequest(HOSTING_HOST, cookie), hosting(null)),
      ).rejects.toMatchObject({ code: "unauthorized" });

      // the same hosting, through the app host (path mode)
      await expect(
        hostingAuth(hostedRequest(appHost, cookie), hosting(HOSTING_HOST)),
      ).rejects.toMatchObject({ code: "unauthorized" });
    });

    it("is rejected by the session API helper", async () => {
      const { signIn } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);
      const { authenticateRequestSession } = await import("@/lib/api/session");

      for (const host of [appHost, HOSTING_HOST]) {
        await expect(
          authenticateRequestSession(
            new NextRequest(`https://${host}/api/chat`, {
              headers: { host, cookie },
            }),
          ),
        ).rejects.toMatchObject({ code: "unauthorized" });
      }
    });

    it("gives tRPC no session", async () => {
      const { signIn, headersFor } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);
      vi.doMock("@agentset/engine/errors", () => ({
        isProviderUnavailableError: () => false,
      }));
      const { createTRPCContext } = await import("@/server/api/trpc");

      for (const host of [appHost, HOSTING_HOST]) {
        const ctx = await createTRPCContext({
          headers: headersFor(host, cookie),
        });
        expect(ctx.session).toBeNull();
      }
    });

    it("is resolved by the middleware session route for its host only", async () => {
      const { signIn } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);
      const { GET } =
        await import("@/app/api/(internal-api)/middleware/session/route");

      const resolve = async (host: string) => {
        const res = await GET(
          new NextRequest(
            `https://${appHost}/api/middleware/session?host=${host}`,
            {
              headers: {
                host: appHost,
                cookie,
                "x-agentset-middleware-secret": INTERNAL_SECRET,
              },
            },
          ),
        );
        expect(res.status).toBe(200);
        return ((await res.json()) as { session: SessionResult }).session;
      };

      expect((await resolve(HOSTING_HOST))?.user.email).toBe(EMAIL);
      for (const host of OTHER_HOSTS) {
        expect(await resolve(host)).toBeNull();
      }
    });
  },
);

describe.each(REGIONS)(
  "a session created on the app host (%s)",
  (region, appHost, env) => {
    it("is stored with its host and works on every host", async () => {
      const { store, signIn, getSession } = await load(region, env);
      const cookie = await signIn(appHost);

      expect(store.session[0]!.host).toBe(appHost);
      for (const host of [appHost, HOSTING_HOST, "other.example.com"]) {
        expect((await getSession(host, cookie))?.user.email).toBe(EMAIL);
      }
    });

    it("keeps working with session and account endpoints", async () => {
      const { signIn, call } = await load(region, env);
      const cookie = await signIn(appHost);

      const sessions = await call(appHost, "/list-sessions", { cookie });
      expect(sessions.status).toBe(200);
      expect(await sessions.json()).toHaveLength(1);

      const update = await call(appHost, "/update-user", {
        method: "POST",
        cookie,
        body: { name: "Changed" },
      });
      expect(update.status).toBe(200);
    });

    it("keeps working with the app-side helpers", async () => {
      const { signIn, headersFor, lib } = await load(region, env);
      const cookie = await signIn(appHost);
      const { hostingAuth } = await import("@/lib/api/hosting-auth");

      const headers = headersFor(appHost, cookie);
      expect((await lib.getAppSession(headers))?.user.email).toBe(EMAIL);
      expect(
        (await lib.getSessionForHost(headers, HOSTING_HOST))?.user.email,
      ).toBe(EMAIL);

      // hosting pages in path mode, and on custom domains as before
      for (const host of [appHost, HOSTING_HOST]) {
        await expect(
          hostingAuth(hostedRequest(host, cookie), hosting(HOSTING_HOST)),
        ).resolves.toBe(true);
      }
    });

    it("can't change its host", async () => {
      const { store, signIn, call, lib } = await load(region, env);
      const cookie = await signIn(appHost);

      const res = await call(appHost, "/update-session", {
        method: "POST",
        cookie,
        body: { host: HOSTING_HOST },
      });
      expect(res.status).toBe(400);

      const { internalAdapter } = await lib.auth.$context;
      const token = store.session[0]!.token as string;
      expect(
        await internalAdapter.updateSession(token, { host: HOSTING_HOST }),
      ).toBeNull();
      expect(store.session[0]!.host).toBe(appHost);
    });
  },
);

describe.each(REGIONS)(
  "a session from before hosts were recorded (%s)",
  (region, appHost, env) => {
    it("keeps working like an app host session", async () => {
      const { store, signIn, getSession, call } = await load(region, env);
      const cookie = await signIn(HOSTING_HOST);
      store.session[0]!.host = null;

      for (const host of [appHost, HOSTING_HOST, "other.example.com"]) {
        expect((await getSession(host, cookie))?.user.email).toBe(EMAIL);
      }
      const sessions = await call(appHost, "/list-sessions", { cookie });
      expect(sessions.status).toBe(200);
    });
  },
);

describe("session host storage", () => {
  it("writes the creating host through the Prisma adapter", async () => {
    mockEnv("us", {});
    const create = vi.fn(({ data }: { data: Row }) =>
      Promise.resolve({ ...data }),
    );
    const db = new Proxy(
      {},
      {
        get: (_, model: string) => ({
          create: model === "session" ? create : vi.fn(),
          findFirst: () =>
            Promise.resolve(model === "user" ? { id: "user_1" } : null),
        }),
      },
    );
    vi.doMock("@agentset/db/client", () => ({ db }));
    vi.doMock("@agentset/api/services/api-key/create", () => ({
      createApiKey: vi.fn(),
    }));
    vi.doMock("@agentset/emails", () => ({ sendEmail: vi.fn() }));

    const { makeAuth } = await import("@/lib/auth");

    for (const host of [HOSTING_HOST, "app.agentset.ai"]) {
      const { internalAdapter } = await makeAuth({
        baseUrl: `https://${host}`,
        isHosting: false,
      }).$context;
      await internalAdapter.createSession("user_1");

      expect(create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            host,
            userId: "user_1",
          }) as Row,
        }),
      );
    }
  });
});

describe("session host rule", () => {
  const load = async (region: Region, env: Record<string, unknown> = {}) => {
    mockEnv(region, env);
    return import("@/lib/session-host");
  };

  it.each(REGIONS)(
    "lets app host and unrecorded sessions be used anywhere on %s",
    async (region, appHost, env) => {
      const { canUseSession } = await load(region, env);

      for (const host of [
        null,
        appHost,
        "staging.agentset.ai",
        "web-abc.vercel.app",
        appHost.toUpperCase(),
      ]) {
        expect(canUseSession({ host }, { scope: "app" })).toBe(true);
        expect(
          canUseSession({ host }, { scope: "hosting", host: HOSTING_HOST }),
        ).toBe(true);
      }
    },
  );

  it.each(REGIONS)(
    "keeps custom domain sessions to that host's hosting on %s",
    async (region, _appHost, env) => {
      const { canUseSession } = await load(region, env);
      const session = { host: HOSTING_HOST };

      expect(canUseSession(session, { scope: "app" })).toBe(false);
      expect(
        canUseSession(session, { scope: "hosting", host: HOSTING_HOST }),
      ).toBe(true);
      expect(
        canUseSession(session, { scope: "hosting", host: "DOCS.example.com" }),
      ).toBe(true);
      for (const host of [...OTHER_HOSTS, "www.docs.example.com"]) {
        expect(canUseSession(session, { scope: "hosting", host })).toBe(false);
      }
    },
  );

  it("treats the API host as a custom host", async () => {
    const { canUseSession } = await load("us");

    expect(canUseSession({ host: "api.agentset.ai" }, { scope: "app" })).toBe(
      false,
    );
  });

  it("refuses sessions loaded without their host", async () => {
    const { canUseSession } = await load("us");

    expect(canUseSession({}, { scope: "app" })).toBe(false);
    expect(canUseSession({ host: undefined }, { scope: "app" })).toBe(false);
    expect(canUseSession({}, { scope: "hosting", host: HOSTING_HOST })).toBe(
      false,
    );
  });

  it("matches a hosting domain with or without www", async () => {
    const { isHostingDomainHost } = await load("us");

    expect(isHostingDomainHost(HOSTING_HOST, HOSTING_HOST)).toBe(true);
    expect(isHostingDomainHost(HOSTING_HOST, "www.docs.example.com")).toBe(
      true,
    );
    expect(isHostingDomainHost(HOSTING_HOST, "DOCS.EXAMPLE.COM")).toBe(true);
    expect(isHostingDomainHost(HOSTING_HOST, "other.example.com")).toBe(false);
    expect(isHostingDomainHost(HOSTING_HOST, "wwwxdocs.example.com")).toBe(
      false,
    );
    expect(isHostingDomainHost(null, HOSTING_HOST)).toBe(false);
  });
});

describe("session host hook", () => {
  // a separate instance on the same store, with a before hook that reads the
  // session itself, placed before or after the session host hook
  const withReader = async (position: "user" | "before" | "after") => {
    const { betterAuth } = await import("better-auth");
    const { createAuthMiddleware, getSessionFromCtx } =
      await import("better-auth/api");
    const { sessionHost } = await import("@/lib/session-host-plugin");

    const reads: unknown[] = [];
    const reader = createAuthMiddleware(async (ctx) => {
      reads.push(await getSessionFromCtx(ctx));
    });
    const readerPlugin = {
      id: "session-reader",
      hooks: { before: [{ matcher: () => true, handler: reader }] },
    } satisfies BetterAuthPlugin;

    return (store: Store) =>
      betterAuth({
        database: memoryAdapter(store),
        secret: AUTH_SECRET,
        baseURL: "https://app.agentset.ai",
        advanced: { useSecureCookies: true },
        session: { freshAge: 0 },
        hooks: position === "user" ? { before: reader } : {},
        plugins:
          position === "after"
            ? [sessionHost({ host: null }), readerPlugin]
            : position === "before"
              ? [readerPlugin, sessionHost({ host: null })]
              : [sessionHost({ host: null })],
      });
  };

  it.each(["user", "before", "after"] as const)(
    "refuses a custom domain session when another hook (%s) reads it",
    async (position) => {
      const { signIn, store } = await load("us");
      const cookie = await signIn(HOSTING_HOST);
      const instance = (await withReader(position))(store);

      await expect(
        instance.api.listSessions({ headers: new Headers({ cookie }) }),
      ).rejects.toMatchObject({ statusCode: 401 });

      const res = await instance.handler(
        new Request("https://app.agentset.ai/api/auth/list-sessions", {
          headers: { cookie },
        }),
      );
      expect(res.status).toBe(401);
    },
  );

  it.each(["user", "before", "after"] as const)(
    "keeps app host sessions working when another hook (%s) reads them",
    async (position) => {
      const { signIn, store } = await load("us");
      const cookie = await signIn("app.agentset.ai");
      const instance = (await withReader(position))(store);

      await expect(
        instance.api.listSessions({ headers: new Headers({ cookie }) }),
      ).resolves.toHaveLength(1);
    },
  );
});

describe("session lookups that fail", () => {
  it("give no session for a host that isn't a valid host", async () => {
    const { signIn, headersFor, lib } = await load("us");
    const cookie = await signIn("app.agentset.ai");

    await expect(
      lib.getSessionForHost(headersFor("x", cookie), "bad host/with space"),
    ).resolves.toBeNull();
  });

  it("make the middleware session route fail instead of answering signed out", async () => {
    const { signIn, store } = await load("us");
    const cookie = await signIn(HOSTING_HOST);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { GET } =
      await import("@/app/api/(internal-api)/middleware/session/route");
    const resolve = (host: string) =>
      GET(
        new NextRequest(
          `https://app.agentset.ai/api/middleware/session?host=${encodeURIComponent(host)}`,
          {
            headers: {
              cookie,
              "x-agentset-middleware-secret": INTERNAL_SECRET,
            },
          },
        ),
      );

    expect((await resolve("bad host/with space")).status).toBeGreaterThan(399);

    Object.defineProperty(store, "session", {
      get: () => {
        throw new Error("database unavailable");
      },
    });
    expect((await resolve(HOSTING_HOST)).status).toBe(500);
  });

  it("make the auth route answer 400 without a host", async () => {
    await load("us");
    const route = await import("@/app/api/(internal-api)/auth/[...all]/route");

    const res = await route.GET(
      new NextRequest("https://app.agentset.ai/api/auth/get-session"),
    );
    expect(res.status).toBe(400);
  });
});

describe("auth instances for hosts", () => {
  it("are built once per host", async () => {
    vi.doMock("better-auth", async (importOriginal) => {
      const original = await importOriginal<typeof BetterAuth>();
      return { ...original, betterAuth: vi.fn(original.betterAuth) };
    });
    const { signIn, headersFor, lib } = await load("us");
    const cookie = await signIn(HOSTING_HOST);
    const { betterAuth } = await import("better-auth");
    const built = () => vi.mocked(betterAuth).mock.calls.length;

    const before = built();
    const headers = headersFor(HOSTING_HOST, cookie);
    for (const host of [HOSTING_HOST, "DOCS.example.com", HOSTING_HOST]) {
      expect((await lib.getSessionForHost(headers, host))?.user.email).toBe(
        EMAIL,
      );
    }
    expect(built() - before).toBe(1);

    expect(
      await lib.getSessionForHost(headers, "other.example.com"),
    ).toBeNull();
    expect(
      (await lib.getSessionForHost(headers, HOSTING_HOST))?.user.email,
    ).toBe(EMAIL);
    expect(built() - before).toBe(2);
  });
});

// a protected hosting served on HOSTING_HOST (and at /a/docs)
const HOSTING_ROUTE = {
  id: "hosting_1",
  slug: "docs",
  protected: true,
  allowedEmails: [EMAIL],
  allowedEmailDomains: [],
  namespaceId: "ns_1",
};

// the proxy, with its internal fetches answered in process; session lookups go
// through the real middleware session route
const loadProxy = async (region: Region, env: Record<string, unknown>) => {
  const loaded = await load(region, env);
  vi.doMock("@vercel/functions", () => ({
    getCache: () => ({
      get: () => Promise.resolve(undefined),
      set: () => Promise.resolve(),
    }),
  }));
  const sessionRoute =
    await import("@/app/api/(internal-api)/middleware/session/route");

  vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
    switch (new URL(url).pathname) {
      case "/api/middleware/session":
        return sessionRoute.GET(
          new NextRequest(url, { headers: init?.headers }),
        );
      case "/api/middleware/hosting":
        return Promise.resolve(Response.json({ hosting: HOSTING_ROUTE }));
      case "/api/middleware/hosting/access":
        return Promise.resolve(Response.json({ hasAccess: true }));
      case "/api/middleware/default-org":
        return Promise.resolve(Response.json({ slug: "acme" }));
      default:
        return Promise.reject(new Error(`unexpected fetch: ${url}`));
    }
  });

  const { proxy } = await import("@/proxy");
  const visit = async (host: string, path: string, cookie: string) =>
    proxy(
      new NextRequest(`https://${host}${path}`, { headers: { host, cookie } }),
      { waitUntil: vi.fn() } as unknown as NextFetchEvent,
    );

  const breakDatabase = () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    Object.defineProperty(loaded.store, "session", {
      get: () => {
        throw new Error("database unavailable");
      },
    });
  };

  return { ...loaded, visit, breakDatabase };
};

const redirectsTo = (res: Response) => res.headers.get("location");
const rewritesTo = (res: Response) => {
  const url = res.headers.get("x-middleware-rewrite");
  return url ? new URL(url).pathname : null;
};

// the Set-Cookie headers that delete a cookie, by name
const deletedCookies = (res: Response) =>
  Object.fromEntries(
    res.headers
      .getSetCookie()
      .filter((value) => /max-age=0/i.test(value))
      .map((value) => [value.split("=")[0]!, value]),
  );

describe.each(REGIONS)(
  "the proxy with a session cookie (%s)",
  (region, appHost, env) => {
    // the app, and a protected hosting on its custom domain
    const SITES = [
      { host: appHost, login: "/app.agentset.ai/login" },
      { host: HOSTING_HOST, login: `/${HOSTING_ROUTE.id}/login` },
    ];

    type Loaded = Awaited<ReturnType<typeof loadProxy>>;
    // cookies that no longer resolve to a session
    const DEAD_COOKIES: [
      string,
      (loaded: Loaded, host: string) => Promise<string>,
    ][] = [
      // e.g. signed with a previous secret
      ["a bad signature", () => Promise.resolve(`${COOKIE}=invalid.invalid`)],
      [
        "a deleted session",
        async ({ signIn, store }, host) => {
          const cookie = await signIn(host);
          store.session.length = 0;
          return cookie;
        },
      ],
      [
        "an expired session",
        async ({ signIn, store }, host) => {
          const cookie = await signIn(host);
          store.session[0]!.expiresAt = new Date(Date.now() - 1000);
          return cookie;
        },
      ],
    ];

    describe.each(SITES)("on $host", ({ host, login }) => {
      it.each(DEAD_COOKIES)(
        "deletes a cookie with %s instead of looping between / and /login",
        async (_label, deadCookie) => {
          const loaded = await loadProxy(region, env);
          const cookie = await deadCookie(loaded, host);

          const home = await loaded.visit(host, "/", cookie);
          expect(redirectsTo(home)).toBe(`https://${host}/login`);
          expect(deletedCookies(home)).toHaveProperty(COOKIE);

          const page = await loaded.visit(host, "/login", cookie);
          expect(redirectsTo(page)).toBeNull();
          expect(rewritesTo(page)).toBe(login);

          const deleted = deletedCookies(page)[COOKIE];
          expect(deleted).toMatch(/path=\//i);
          expect(deleted).toMatch(/secure/i);
        },
      );

      it("keeps the cookie and shows the login page when the session can't be checked", async () => {
        const loaded = await loadProxy(region, env);
        const cookie = await loaded.signIn(host);
        loaded.breakDatabase();

        const home = await loaded.visit(host, "/", cookie);
        expect(redirectsTo(home)).toBe(`https://${host}/login`);
        expect(deletedCookies(home)).toEqual({});

        const page = await loaded.visit(host, "/login", cookie);
        expect(redirectsTo(page)).toBeNull();
        expect(rewritesTo(page)).toBe(login);
        expect(deletedCookies(page)).toEqual({});
      });

      it("sends a signed in visitor from /login home", async () => {
        const loaded = await loadProxy(region, env);
        const cookie = await loaded.signIn(host);

        const page = await loaded.visit(host, "/login", cookie);
        expect(redirectsTo(page)).toBe(`https://${host}/`);
        expect(deletedCookies(page)).toEqual({});
      });
    });

    it("opens the dashboard and the hosting for a signed in visitor", async () => {
      const loaded = await loadProxy(region, env);

      const app = await loaded.visit(
        appHost,
        "/",
        await loaded.signIn(appHost),
      );
      expect(redirectsTo(app)).toBe(`https://${appHost}/acme`);

      const hosting = await loaded.visit(
        HOSTING_HOST,
        "/",
        await loaded.signIn(HOSTING_HOST),
      );
      expect(rewritesTo(hosting)).toBe(`/${HOSTING_ROUTE.id}/`);
    });

    it("deletes a dead cookie on a hosting in path mode", async () => {
      const { visit } = await loadProxy(region, env);

      const res = await visit(appHost, "/a/docs", `${COOKIE}=invalid.invalid`);
      expect(redirectsTo(res)).toBe(`https://${appHost}/login?r=%2Fa%2Fdocs`);
      expect(deletedCookies(res)).toHaveProperty(COOKIE);
    });
  },
);
