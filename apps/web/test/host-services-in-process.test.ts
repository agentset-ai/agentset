/**
 * Start page loads resolve hostings, sessions, hosting access and the
 * default organization in process (test/helpers/start-visit.ts). They never
 * call back into the app over HTTP, and the internal routes the Next proxy
 * once fetched (`/api/middleware/*`) are gone.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";
import { visit } from "./helpers/start-visit";

type Region = "us" | "eu";

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
};

const REGIONS: [Region, string, Record<string, unknown>][] = [
  ["us", "app.agentset.ai", {}],
  ["eu", "eu.agentset.ai", EU_HOSTNAMES],
];

const COOKIE = "__Secure-better-auth.session_token=token.signature";

const HOSTINGS = {
  "docs.example.com": {
    id: "hosting_open",
    slug: "docs",
    protected: false,
    allowedEmails: [],
    allowedEmailDomains: [],
    namespaceId: "ns_1",
    namespace: { organization: { name: "Acme" } },
  },
  "secret.example.com": {
    id: "hosting_secret",
    slug: "secret",
    protected: true,
    allowedEmails: [],
    allowedEmailDomains: ["example.com"],
    namespaceId: "ns_1",
    namespace: { organization: { name: "Acme" } },
  },
} as const;

const load = (region: Region, env: Record<string, unknown>, email: string) => {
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

  const user = { id: "user_1", email };
  const loadSessionForHost = vi.fn((_headers: Headers, _host: string) =>
    Promise.resolve({ user, session: { activeOrganizationId: null } }),
  );
  vi.doMock("@/lib/auth", () => ({ loadSessionForHost }));

  const findHosting = ({
    where,
  }: {
    where: { domain?: { slug: string }; slug?: string };
  }) =>
    Promise.resolve(
      Object.entries(HOSTINGS).find(([domain, hosting]) =>
        where.domain
          ? where.domain.slug === domain
          : where.slug === hosting.slug,
      )?.[1] ?? null,
    );
  // the hosting, member and default organization lookups (Drizzle)
  vi.doMock("@agentset/db/client", () => ({
    drizzleDb: {
      query: {
        hosting: { findFirst: findHosting },
        member: { findFirst: () => Promise.resolve(undefined) },
        organization: { findFirst: () => Promise.resolve({ slug: "acme" }) },
      },
    },
  }));

  const fetchMock = vi.fn(() => Promise.reject(new Error("no fetch")));
  vi.stubGlobal("fetch", fetchMock);

  const pageLoad = (host: string, pathname: string) =>
    visit(`https://${host}${pathname}`, { host, cookie: COOKIE });

  return { visit: pageLoad, fetchMock, loadSessionForHost };
};

/** Where a page load ends up: the redirect, or the page it renders. */
const routed = (res: Awaited<ReturnType<typeof visit>>) =>
  res.location ?? res.page;

afterEach(() => {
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

describe.each(REGIONS)("page loads on %s", (region, appHost, env) => {
  it("route every host class without an HTTP call", async () => {
    const { visit, fetchMock } = load(region, env, "user@example.com");

    const cases: [string, string, string][] = [
      [appHost, "/", "/acme"],
      [appHost, "/login", "/"],
      [appHost, "/acme", "app:/acme"],
      [appHost, "/a/docs", "hosting:page"],
      ["docs.example.com", "/search", "hosting:page"],
      ["WWW.Docs.Example.com", "/", "hosting:page"],
      // normalized once: one www. only
      ["www.www.docs.example.com", "/", "not-found"],
      ["secret.example.com", "/", "hosting:page"],
      ["unknown.example.com", "/", "not-found"],
      ["web-git-main.vercel.app", "/acme", "app:/acme"],
    ];
    for (const [host, pathname, expected] of cases) {
      expect(routed(await visit(host, pathname)), `${host}${pathname}`).toBe(
        expected,
      );
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deny a signed-in visitor who isn't allowed, without an HTTP call", async () => {
    const { visit, fetchMock } = load(region, env, "user@other.com");

    expect(routed(await visit("secret.example.com", "/"))).toBe(
      "hosting:not-allowed",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resolve the session for the request host", async () => {
    const { visit, loadSessionForHost } = load(region, env, "user@example.com");

    await visit("secret.example.com", "/");
    await visit(appHost, "/");

    expect(loadSessionForHost.mock.calls.map(([, host]) => host)).toEqual([
      "secret.example.com",
      appHost,
    ]);
    // the visitor's cookies are what the lookup reads
    const [headers] = loadSessionForHost.mock.calls[0]!;
    expect(headers.get("cookie")).toBe(COOKIE);
  });
});

describe("internal middleware routes", () => {
  const src = fileURLToPath(new URL("../src", import.meta.url));
  const roots = [
    src,
    fileURLToPath(new URL("../../../packages/api/src", import.meta.url)),
  ];
  const sources = (root: string) =>
    readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .map((file) => path.join(root, file));

  it("are gone", () => {
    // the Next route folder, and none on Start either
    for (const dir of [
      "app/api/(internal-api)/middleware",
      "routes/api/middleware",
      "routes/api/middleware.ts",
    ]) {
      expect(existsSync(path.join(src, dir)), dir).toBe(false);
    }
  });

  it("are not called from anywhere, with their shared secret", () => {
    const callers = roots
      .flatMap(sources)
      .filter((file) =>
        /\/api\/middleware|middleware-secret|INTERNAL_MIDDLEWARE_SECRET|internal-api|isInternalMiddlewareRequest|export const findHosting\b/.test(
          readFileSync(file, "utf8"),
        ),
      );

    expect(callers).toEqual([]);
  });
});
