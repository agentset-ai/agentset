/**
 * The proxy resolves hostings, sessions, hosting access and the default
 * organization in process (L3-01). It never calls back into the app over
 * HTTP, and the internal routes it used to call are gone.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createFakeRedis,
  vercelFunctionsMock,
} from "@agentset/test-utils/fakes";

import { mockWebEnv } from "./helpers/env";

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
  },
  "secret.example.com": {
    id: "hosting_secret",
    slug: "secret",
    protected: true,
    allowedEmails: [],
    allowedEmailDomains: ["example.com"],
    namespaceId: "ns_1",
  },
} as const;

const load = async (
  region: Region,
  env: Record<string, unknown>,
  email: string,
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
  vi.doMock("@vercel/functions", vercelFunctionsMock);
  vi.doMock("@agentset/api/redis", () => ({ redis: createFakeRedis() }));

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
  vi.doMock("@agentset/db/client", () => ({
    db: {
      hosting: {
        findFirst: findHosting,
        findUnique: () => Promise.resolve(HOSTINGS["secret.example.com"]),
      },
      user: { findUnique: () => Promise.resolve(user) },
      member: { findFirst: () => Promise.resolve(null) },
      organization: { findFirst: () => Promise.resolve({ slug: "acme" }) },
    },
  }));

  const fetchMock = vi.fn(() => Promise.reject(new Error("no fetch")));
  vi.stubGlobal("fetch", fetchMock);

  const { proxy } = await import("@/proxy");
  const visit = (host: string, pathname: string) =>
    proxy(
      new NextRequest(`https://${host}${pathname}`, {
        headers: { host, cookie: COOKIE },
      }),
    );

  return { visit, fetchMock, loadSessionForHost };
};

const routed = (res: Response) =>
  res.headers.get("location") ??
  new URL(res.headers.get("x-middleware-rewrite") ?? "http://x/none").pathname;

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const name of [
    "@/env.client",
    "@/env.server",
    "@vercel/functions",
    "@agentset/api/redis",
    "@/lib/auth",
    "@agentset/db/client",
  ]) {
    vi.doUnmock(name);
  }
});

describe.each(REGIONS)("the proxy on %s", (region, appHost, env) => {
  it("routes every host class without an HTTP call", async () => {
    const { visit, fetchMock } = await load(region, env, "user@example.com");

    const cases: [string, string, string][] = [
      [appHost, "/", `https://${appHost}/acme`],
      [appHost, "/login", `https://${appHost}/`],
      [appHost, "/acme", "/app.agentset.ai/acme"],
      [appHost, "/a/docs", "/hosting_open/"],
      ["docs.example.com", "/chat", "/hosting_open/chat"],
      ["WWW.Docs.Example.com", "/", "/hosting_open/"],
      // normalized once: one www. only
      ["www.www.docs.example.com", "/", "/hosting-not-found"],
      ["secret.example.com", "/", "/hosting_secret/"],
      ["unknown.example.com", "/", "/hosting-not-found"],
      ["web-git-main.vercel.app", "/acme", "/app.agentset.ai/acme"],
    ];
    for (const [host, pathname, expected] of cases) {
      expect(routed(await visit(host, pathname)), `${host}${pathname}`).toBe(
        expected,
      );
    }

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("denies a signed-in visitor who isn't allowed, without an HTTP call", async () => {
    const { visit, fetchMock } = await load(region, env, "user@other.com");

    expect(routed(await visit("secret.example.com", "/"))).toBe(
      "/hosting_secret/not-allowed",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("resolves the session for the request host", async () => {
    const { visit, loadSessionForHost } = await load(
      region,
      env,
      "user@example.com",
    );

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

  it("are gone", () => {
    expect(
      existsSync(path.join(src, "app/api/(internal-api)/middleware")),
    ).toBe(false);
  });

  it("are not called from anywhere in the app", () => {
    const callers = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) =>
        /\/api\/middleware|middleware-secret|INTERNAL_MIDDLEWARE_SECRET|lib\/internal-api|isInternalMiddlewareRequest/.test(
          readFileSync(path.join(src, file), "utf8"),
        ),
      );
    expect(callers).toEqual([]);
  });
});
