import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "../helpers/env";

const load = async () => {
  vi.resetModules();
  vi.stubEnv("PORT", "3000");
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
    },
  }));
  return {
    ...(await import("@/lib/host-rewrite")),
    ...(await import("@/lib/start/request")),
  };
};

let mod: Awaited<ReturnType<typeof load>>;

beforeEach(async () => {
  mod = await load();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
});

const APP = "app.agentset.ai";
const API = "api.agentset.ai";
const CUSTOM = "docs.acme.com";

const input = (host: string, path: string) => {
  const url = new URL(`https://${host}${path}`);
  const result = mod.hostRewrite.input({ url });
  return result ? `${result.pathname}${result.search}` : undefined;
};

const output = (host: string, path: string) => {
  const url = new URL(`https://${host}${path}`);
  const result = mod.hostRewrite.output({ url });
  return result ? `${result.pathname}${result.search}` : undefined;
};

describe("hostRewrite.input", () => {
  it.each<[string, string, string | undefined]>([
    // API host: every path gets the /api prefix
    [API, "/v1/namespace", "/api/v1/namespace"],
    [API, "/health", "/api/health"],
    [API, "/", "/api/"],
    [API, "/_hosting/x", "/api/_hosting/x"],
    [API, "/v1/x?a=1", "/api/v1/x?a=1"],
    [`WWW.${API.toUpperCase()}`, "/v1/x", "/api/v1/x"],
    ["api.localhost:3000", "/v1/x", "/api/v1/x"],
    // passthrough on every host
    [API, "/api/v1/x", undefined],
    [API, "/openapi.json", undefined],
    [CUSTOM, "/api/health", undefined],
    [CUSTOM, "/robots.txt", undefined],
    [CUSTOM, "/_serverFn/abc", undefined],
    [CUSTOM, "/_proxy/posthog/ingest/x", undefined],
    [CUSTOM, "/assets/index.js", undefined],
    [CUSTOM, "/icons/a.png", undefined],
    [CUSTOM, "/favicon.ico", undefined],
    // Next's build assets, still requested by tabs opened before Start
    [API, "/_next/static/chunks/a.js", undefined],
    [CUSTOM, "/_next/static/chunks/a.js", undefined],
    // app hosts (preview deployments too)
    [APP, "/", undefined],
    [APP, "/acme", undefined],
    ["localhost:3000", "/login", undefined],
    [APP, "/a/acme", "/_hosting/s.acme"],
    [APP, "/a/acme/search?q=1", "/_hosting/s.acme/search?q=1"],
    ["agentset-git-x.vercel.app", "/a/acme", "/_hosting/s.acme"],
    // the internal hosting subtree: nested under a path no route matches
    [APP, "/_hosting/d.other.com", "/__blocked/_hosting/d.other.com"],
    [APP, "/_hosting", "/__blocked/_hosting"],
    [APP, "/_hostingfoo", "/__blocked/_hostingfoo"],
    [APP, "/_HOSTING/s.acme", "/__blocked/_HOSTING/s.acme"],
    [APP, "/_Hosting/x?q=1", "/__blocked/_Hosting/x?q=1"],
    [APP, "/%5Fhosting/x", "/__blocked/%5Fhosting/x"],
    [APP, "/%5fHOSTING/x", "/__blocked/%5fHOSTING/x"],
    [APP, "/__blocked/x", undefined],
    // custom domains
    [CUSTOM, "/", `/_hosting/d.${CUSTOM}`],
    [CUSTOM, "/search", `/_hosting/d.${CUSTOM}/search`],
    [`www.${CUSTOM}`, "/", `/_hosting/d.${CUSTOM}`],
    [CUSTOM, "/api", `/_hosting/d.${CUSTOM}/api`],
  ])("%s %s → %s", (host, path, expected) => {
    expect(input(host, path)).toBe(expected);
  });
});

describe("hostRewrite.output", () => {
  it.each<[string, string, string | undefined]>([
    [APP, "/_hosting/s.acme", "/a/acme"],
    [APP, "/_hosting/s.acme/search?q=1", "/a/acme/search?q=1"],
    [CUSTOM, `/_hosting/d.${CUSTOM}`, "/"],
    [CUSTOM, `/_hosting/d.${CUSTOM}/search`, "/search"],
    [APP, "/acme", undefined],
    [API, "/api/v1/x", undefined],
    // blocked paths map back to the public path (no canonical redirect)
    [APP, "/__blocked/_hosting/d.other.com", "/_hosting/d.other.com"],
    [APP, "/__blocked/_HOSTING/x?q=1", "/_HOSTING/x?q=1"],
    [APP, "/__blocked/%5Fhosting/x", "/%5Fhosting/x"],
    [APP, "/__blocked/x", undefined],
    [APP, "/__blocked", undefined],
  ])("%s %s → %s", (host, path, expected) => {
    expect(output(host, path)).toBe(expected);
  });
});

it.each(["/_hosting/x", "/_HOSTING/s.acme/", "/%5Fhosting/x", "/_hosting"])(
  "app host %s: input and output round-trip",
  (path) => {
    const url = new URL(`https://${APP}${path}`);
    const internal = mod.hostRewrite.input({ url: new URL(url) });
    expect(internal?.pathname.startsWith("/__blocked/")).toBe(true);
    expect(mod.hostRewrite.output({ url: new URL(internal!) })?.href).toBe(
      url.href,
    );
  },
);

describe("internalPathname", () => {
  it("is the rewritten path, or the path itself", () => {
    expect(mod.internalPathname(`https://${API}/rpc/x?y=1`)).toBe("/api/rpc/x");
    expect(mod.internalPathname(`https://${APP}/api/rpc/x`)).toBe("/api/rpc/x");
    expect(mod.internalPathname(`https://${APP}/acme`)).toBe("/acme");
  });
});

describe("needsCsrfCheck", () => {
  const check = (
    host: string,
    path: string,
    handlerType: "serverFn" | "router" = "router",
  ) =>
    mod.needsCsrfCheck({
      handlerType,
      request: new Request(`https://${host}${path}`, { method: "POST" }),
      pathname: new URL(`https://${host}${path}`).pathname,
    });

  it.each<[string, string]>([
    [APP, "/api/rpc"],
    [APP, "/api/rpc/x"],
    [CUSTOM, "/api/rpc/namespace.list"],
    [API, "/rpc/x"],
    [API, "/api/rpc/x"],
    // folded like the router matches
    [APP, "/API/RPC/x"],
    [APP, "/Api/Rpc"],
    [APP, "/api/%72pc/x"],
    [APP, "/api//rpc/x"],
    [APP, "/api/rpc%2Fx"],
    [API, "/RPC/x"],
    [CUSTOM, "/API/rpc/x"],
  ])("checks %s %s", (host, path) => {
    expect(check(host, path)).toBe(true);
  });

  it.each<[string, string]>([
    [APP, "/api/v1/x"],
    [API, "/v1/x"],
    [API, "/v1/rpc/x"],
    [APP, "/api/chat"],
    [APP, "/api/rpcx"],
    [APP, "/api/auth/sign-in"],
    [APP, "/api/webhooks/stripe"],
    [APP, "/rpc/x"],
    [CUSTOM, "/rpc/x"],
    [APP, "/acme"],
  ])("skips %s %s", (host, path) => {
    expect(check(host, path)).toBe(false);
  });

  it("checks every server function", () => {
    expect(check(APP, "/_serverFn/abc", "serverFn")).toBe(true);
    expect(check(CUSTOM, "/_serverFn/abc", "serverFn")).toBe(true);
  });

  it("uses the middleware path, not the raw request URL", () => {
    expect(
      mod.needsCsrfCheck({
        handlerType: "router",
        request: new Request(`https://${APP}/api/%2572pc/x`),
        pathname: "/api/rpc/x",
      }),
    ).toBe(true);
  });
});

describe("isApiPath", () => {
  it.each(["/api", "/api/v1/x", "/API", "/Api/rpc/x", "/%61pi", "//api/x"])(
    "%s is an API path",
    (path) => expect(mod.isApiPath(path)).toBe(true),
  );

  it.each(["/", "/apiary", "/login", "/acme/api", "/a/acme"])(
    "%s is not",
    (path) => expect(mod.isApiPath(path)).toBe(false),
  );
});

describe("trailingSlashRedirect", () => {
  const redirect = (host: string, path: string) => {
    const res = mod.trailingSlashRedirect(`https://${host}${path}`);
    return (
      res && {
        status: res.status,
        location: res.headers.get("location"),
        refresh: res.headers.get("refresh"),
        body: res.body,
      }
    );
  };

  it.each<[string, string, string]>([
    [API, "/health/", "/health"],
    [API, "/v1/namespace/", "/v1/namespace"],
    [API, "/v1/x//", "/v1/x"],
    [API, "/v1/x/?a=1&b=2", "/v1/x?a=1&b=2"],
    [APP, "/api/", "/api"],
    [APP, "/api/v1/namespace/", "/api/v1/namespace"],
    [CUSTOM, "/api/health/", "/api/health"],
    // pages, as Next
    [APP, "/acme/", "/acme"],
    [APP, "/a/acme/", "/a/acme"],
    [APP, "/a/acme//?q=1", "/a/acme?q=1"],
    [CUSTOM, "/search/", "/search"],
    // leading slashes as one: the location stays on this origin
    [APP, "//elsewhere.example/", "/elsewhere.example"],
    [APP, "///elsewhere.example//", "/elsewhere.example"],
    [APP, "/\\elsewhere.example/", "/elsewhere.example"],
    [API, "//elsewhere.example/v1/?a=1", "/elsewhere.example/v1?a=1"],
    [CUSTOM, "//", "/"],
  ])("%s %s → 308 %s", (host, path, location) => {
    expect(redirect(host, path)).toEqual({
      status: 308,
      location,
      refresh: `0;url=${location}`,
      body: null,
    });
  });

  it.each<[string, string]>([
    [API, "/"],
    [API, "/health"],
    [APP, "/"],
    [APP, "/_serverFn/abc/"],
    [CUSTOM, "/"],
  ])("leaves %s %s", (host, path) => {
    expect(redirect(host, path)).toBeUndefined();
  });
});

describe("withHtmlAccept", () => {
  const send = (
    host: string,
    path: string,
    accept: string | null,
    method = "GET",
  ) => {
    const headers = new Headers({ host });
    if (accept !== null) headers.set("accept", accept);
    const request = new Request(`https://${host}${path}`, { method, headers });
    return { request, result: mod.withHtmlAccept(request) };
  };

  it.each<[string, string, string]>([
    // dashboard, login, invitation, hosting pages (path mode, custom domain)
    [APP, "/acme", "application/json"],
    [APP, "/acme/settings?tab=1", "application/json"],
    [APP, "/login", "image/*"],
    [APP, "/invitation/x", "application/json; q=1"],
    [APP, "/a/acme", "application/json"],
    [APP, "/a/acme/search", "text/plain"],
    [CUSTOM, "/", "application/json"],
    [CUSTOM, "/search", "application/json"],
    // a path no route matches: the not-found page
    [APP, "/acme/nope", "application/json"],
    // case-sensitive like Start's test: it would 406
    [APP, "/acme", "TEXT/HTML"],
    // the router matches /api in any case, a custom domain's /API is a
    // hosting page
    [CUSTOM, "/API/x", "application/json"],
  ])("%s %s with Accept %s: text/html first", (host, path, accept) => {
    const { request, result } = send(host, path, accept);
    expect(result).not.toBe(request);
    expect(result.url).toBe(request.url);
    expect(result.method).toBe("GET");
    expect(result.headers.get("accept")).toBe(`text/html, ${accept}`);
    expect(result.headers.get("host")).toBe(host);
  });

  it("keeps the method, other headers and the abort signal", () => {
    const controller = new AbortController();
    const request = new Request(`https://${APP}/acme`, {
      method: "HEAD",
      headers: { accept: "application/json", cookie: "a=b", host: APP },
      signal: controller.signal,
    });
    const result = mod.withHtmlAccept(request);
    expect(result.method).toBe("HEAD");
    expect(result.headers.get("accept")).toBe("text/html, application/json");
    expect(result.headers.get("cookie")).toBe("a=b");
    expect(result.signal.aborted).toBe(false);
    controller.abort();
    expect(result.signal.aborted).toBe(true);
  });

  it.each<[string, string, string | null]>([
    // what Start already serves as a page (Headers trims blanks away)
    [APP, "/acme", null],
    [APP, "/acme", ""],
    [APP, "/acme", " "],
    [APP, "/acme", "*/*"],
    [APP, "/acme", "text/html"],
    [APP, "/acme", "text/html,application/xhtml+xml"],
    [APP, "/acme", "application/json, text/html;q=0.9"],
    [APP, "/acme", "application/json,*/*;q=0.8"],
    // API paths on every host, every path on the API host
    [APP, "/api/nope", "application/json"],
    [APP, "/api", "application/json"],
    [APP, "/API/nope", "application/json"],
    [APP, "/%61pi/nope", "application/json"],
    [APP, "//api/nope", "application/json"],
    [APP, "/api/v1/namespace", "application/json"],
    [CUSTOM, "/api/health", "application/json"],
    [API, "/", "application/json"],
    [API, "/nope", "application/json"],
    [API, "/v1/namespace", "application/json"],
    [API, "/health", "application/json"],
    // server functions, files and metadata routes
    [APP, "/_serverFn/abc", "application/json"],
    [CUSTOM, "/_serverFn/abc", "application/json"],
    [APP, "/assets/app.js", "*/*;q=0.1, application/javascript"],
    [APP, "/assets/app.css", "text/css"],
    [APP, "/icons/favicon-32x32.png", "image/png"],
    [CUSTOM, "/favicon.ico", "image/*"],
    [APP, "/robots.txt", "text/plain"],
    [APP, "/sitemap.xml", "application/xml"],
    [APP, "/manifest.webmanifest", "application/manifest+json"],
    [APP, "/openapi.json", "application/json"],
    [APP, "/_next/static/x.js", "application/javascript"],
    [APP, "/_proxy/x", "application/json"],
  ])("leaves %s %s with Accept %s", (host, path, accept) => {
    const { request, result } = send(host, path, accept);
    expect(result).toBe(request);
  });

  it.each(["POST", "PUT", "DELETE", "OPTIONS"])("leaves %s", (method) => {
    const { request, result } = send(APP, "/acme", "application/json", method);
    expect(result).toBe(request);
  });
});
