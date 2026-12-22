/**
 * TanStack Start scaffold (L3-04, E2E_TARGET=start only): host rewrite of
 * the API mounts, JSON 404s (M-1), the API trailing-slash 308 (M-17), 405 +
 * Allow on hand-written routes (M-16), pages whatever the Accept (ACC) and
 * the CSRF scope (server functions and `/api/rpc/*`, never the public API).
 * Raw requests with a `Host` header. The REST handler serves the procedures
 * cut over to oRPC (test/contract/cutover.json, L2-06/L2-07): a known `/v1`
 * path with an unknown key gets the JSON 401 of the API key check once its
 * procedure is on oRPC, else the JSON 404 of unmatched paths. An allowed RPC
 * request reaches the RPC route (L3-05): a procedure's answer on app hosts,
 * the JSON 404 elsewhere (M-2).
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { login } from "../support/auth";
import { HOSTS, region } from "../support/config";
import { target, webRoot } from "../support/env";
import { expect, test } from "../support/fixtures";
import { bearer, hostRequest, HTML, JSON_ACCEPT } from "../support/http";
import { WORLD } from "../support/world";

const { app, api, apiProd, publicDomain } = HOSTS;

const NOT_FOUND = {
  success: false,
  error: {
    code: "not_found",
    message: "The requested endpoint does not exist.",
    doc_url: "https://docs.agentset.ai/api-reference/errors#not-found",
  },
};

/**
 * `/_serverFn/<id>` of src/lib/start/ping.ts, in e2e builds only
 * (VITE_E2E=1): a build hashes `<file>--<compiled handler name>` (the 200
 * rows below prove the id).
 */
const PING = `/_serverFn/${createHash("sha256")
  .update("src/lib/start/ping.ts--ping_createServerFn_handler")
  .digest("hex")}`;

const PONG = /"pong"/;

interface Case {
  id: string;
  desc: string;
  host: string;
  path: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** sent with the owner's session cookie */
  session?: boolean;
  expect: (res: Awaited<ReturnType<typeof hostRequest>>) => void;
}

const jsonNotFound: Case["expect"] = (res) => {
  expect(res.status).toBe(404);
  expect(res.headers["content-type"]).toBe("application/json");
  expect(res.json()).toEqual(NOT_FOUND);
};

/** Procedures the REST handler serves (`"orpc"`) or legacy route files serve. */
const cutover = JSON.parse(
  readFileSync(join(webRoot, "test/contract/cutover.json"), "utf8"),
) as Record<string, "legacy" | "orpc">;

/** An unknown `agentset_` key: EU points it to the US API before any lookup. */
const invalidApiKey: Case["expect"] = (res) => {
  expect(res.status).toBe(401);
  expect(res.headers["content-type"]).toBe("application/json");
  expect(res.json()).toEqual({
    success: false,
    error: {
      code: "unauthorized",
      message:
        region === "eu"
          ? "This API key belongs to the US region; use https://api.agentset.ai"
          : "Unauthorized: Invalid API key.",
      doc_url: "https://docs.agentset.ai/api-reference/errors#unauthorized",
    },
  });
};

/** A direct 404, no redirect to an internal path first. */
const pageNotFound: Case["expect"] = (res) => {
  expect(res.status).toBe(404);
  expect(res.headers.location).toBeUndefined();
};

const forbidden: Case["expect"] = (res) => {
  expect(res.status).toBe(403);
};

const redirect =
  (location: string): Case["expect"] =>
  (res) => {
    expect(res.status).toBe(308);
    expect(res.headers.location).toBe(location);
    expect(res.headers.refresh).toBe(`0;url=${location}`);
  };

/** A bare 404 that no cache keeps: no page, redirect or hosting lookup. */
const fileNotFound: Case["expect"] = (res) => {
  expect(res.status).toBe(404);
  expect(res.headers["cache-control"]).toBe("no-store");
  expect(res.headers.location).toBeUndefined();
};

/** Paths only files (or Next) served, on every host. */
const FILE_PATHS = [
  "/_next/static/chunks/e2e-stale.js",
  "/icons/e2e-missing",
  "/icons/nested/e2e-missing.png",
  "/_proxy/e2e-missing",
];

const methodNotAllowed: Case["expect"] = (res) => {
  expect(res.status).toBe(405);
  expect(res.body).toBe("");
  expect(res.headers.allow).toBe("GET, HEAD, OPTIONS");
};

const pong: Case["expect"] = (res) => {
  expect(res.status).toBe(200);
  expect(res.body).toMatch(PONG);
};

/** A page, not Start's JSON 406 for an Accept without text/html. */
const htmlPage: Case["expect"] = (res) => {
  expect(res.status, res.body.slice(0, 200)).toBe(200);
  expect(res.headers["content-type"]).toMatch(/^text\/html/);
};

const temporaryRedirect =
  (location: string): Case["expect"] =>
  (res) => {
    expect(res.status).toBe(307);
    expect(res.headers.location).toBe(location);
  };

/** A dashboard procedure (WORLD's organization). */
const RPC_LIST = "/api/rpc/public/namespaces/list";

const rpcPost = (headers: Record<string, string>) => ({
  method: "POST",
  headers: {
    "content-type": "application/json",
    "x-organization-id": WORLD.org.id,
    ...headers,
  },
  body: "{}",
  session: true,
});

const ok: Case["expect"] = (res) => {
  expect(res.status, res.body).toBe(200);
};

const post = (headers: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "content-type": "application/json", ...headers },
  body: "{}",
});

const CASES: Case[] = [
  // API: both mounts reach the REST handler, the request URL unchanged
  {
    id: "API1",
    desc: "api host /v1/* (POST, key, query)",
    host: api,
    path: "/v1/namespace/ns_1/search?x=1",
    ...post(bearer("agentset_e2e_unknown_key")),
    expect: cutover.search === "orpc" ? invalidApiKey : jsonNotFound,
  },
  {
    id: "API1",
    desc: "api host /health",
    host: api,
    path: "/health",
    expect: (res) => {
      expect(res.status).toBe(200);
      expect(res.json()).toMatchObject({ status: "healthy" });
    },
  },
  {
    id: "API1",
    desc: "prod api host /v1/*",
    host: apiProd,
    path: "/v1/x",
    expect: jsonNotFound,
  },
  {
    id: "API2",
    desc: "app host /api/v1/*",
    host: app,
    path: "/api/v1/x",
    expect: jsonNotFound,
  },
  {
    id: "API2",
    desc: "custom domain /api/v1/*",
    host: publicDomain,
    path: "/api/v1/x",
    expect: jsonNotFound,
  },
  {
    id: "API2",
    desc: "api host /api/v1/* (double prefix)",
    host: api,
    path: "/api/v1/x",
    expect: jsonNotFound,
  },

  // 404: unmatched API paths answer JSON whatever the Accept (M-1)
  {
    id: "404",
    desc: "api host unknown path",
    host: api,
    path: "/nope",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },
  {
    id: "404",
    desc: "api host unknown version",
    host: api,
    path: "/v2/thing",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },
  {
    id: "404",
    desc: "app host /api unknown path",
    host: app,
    path: "/api/nope",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },
  {
    id: "404",
    desc: "app host /api unknown path, POST, no Accept",
    host: app,
    path: "/api/nope",
    method: "POST",
    body: "{}",
    expect: jsonNotFound,
  },
  {
    id: "404",
    desc: "api host /v1 unmatched",
    host: api,
    path: "/v1/missing",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },
  {
    id: "404",
    desc: "api host /api/* unknown path, Accept html",
    host: api,
    path: "/api/nope",
    headers: { accept: "text/html" },
    expect: jsonNotFound,
  },

  // BARE: the API roots
  {
    id: "BARE",
    desc: "api host /",
    host: api,
    path: "/",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },
  {
    id: "BARE",
    desc: "app host /api",
    host: app,
    path: "/api",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },
  {
    id: "BARE",
    desc: "app host /api, Accept */*",
    host: app,
    path: "/api",
    headers: { accept: "*/*" },
    expect: jsonNotFound,
  },
  {
    id: "BARE",
    desc: "app host /api/ (M-17)",
    host: app,
    path: "/api/",
    headers: JSON_ACCEPT,
    expect: redirect("/api"),
  },
  {
    id: "BARE",
    desc: "app host /api/v1",
    host: app,
    path: "/api/v1",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },

  // M-17: API trailing slash → 308 to the slashless path, query kept
  {
    id: "M-17",
    desc: "api host",
    host: api,
    path: "/health/?a=1",
    expect: redirect("/health?a=1"),
  },
  {
    id: "M-17",
    desc: "api host /v1",
    host: api,
    path: "/v1/namespace/",
    expect: redirect("/v1/namespace"),
  },
  {
    id: "M-17",
    desc: "app host /api/v1",
    host: app,
    path: "/api/v1/namespace/",
    expect: redirect("/api/v1/namespace"),
  },
  {
    id: "M-17",
    desc: "custom domain /api",
    host: publicDomain,
    path: "/api/health/",
    expect: redirect("/api/health"),
  },

  // 405: hand-written routes answer every method (M-16)
  {
    id: "405",
    desc: "app host POST /api/health",
    host: app,
    path: "/api/health",
    method: "POST",
    headers: JSON_ACCEPT,
    expect: methodNotAllowed,
  },
  {
    id: "405",
    desc: "app host POST /api/health, Accept */*",
    host: app,
    path: "/api/health",
    method: "POST",
    expect: methodNotAllowed,
  },
  {
    id: "405",
    desc: "api host PUT /openapi.json",
    host: api,
    path: "/openapi.json",
    method: "PUT",
    expect: methodNotAllowed,
  },

  // FILE: unknown file paths answer a fast 404 on every host
  ...FILE_PATHS.flatMap((path) =>
    [app, api, publicDomain].flatMap((host): Case[] => [
      {
        id: "FILE",
        desc: "page load",
        host,
        path,
        headers: HTML,
        expect: fileNotFound,
      },
      {
        id: "FILE",
        desc: "POST with a session",
        host,
        path,
        method: "POST",
        session: true,
        expect: fileNotFound,
      },
    ]),
  ),
  // bare /icons is a dashboard path (an org slug), as on Next
  {
    id: "FILE",
    desc: "bare /icons with a session: the dashboard",
    host: app,
    path: "/icons",
    headers: HTML,
    session: true,
    expect: (res) => {
      expect(res.status).toBe(200);
      expect(res.headers["content-type"]).toMatch(/^text\/html/);
    },
  },

  // ACC: a page load whose Accept lacks text/html and */* gets the page (or
  // its redirect) as on Next, not Start's JSON 406; API paths keep JSON
  ...[JSON_ACCEPT, { accept: "image/*" }].flatMap((headers): Case[] => [
    {
      id: "ACC",
      desc: `dashboard page, Accept ${headers.accept}`,
      host: app,
      path: `/${WORLD.org.slug}`,
      headers,
      session: true,
      expect: htmlPage,
    },
    {
      id: "ACC",
      desc: `custom domain hosting page, Accept ${headers.accept}`,
      host: publicDomain,
      path: "/",
      headers,
      expect: htmlPage,
    },
  ]),
  {
    id: "ACC",
    desc: "dashboard page, HEAD, Accept JSON",
    host: app,
    path: `/${WORLD.org.slug}`,
    method: "HEAD",
    headers: JSON_ACCEPT,
    session: true,
    expect: htmlPage,
  },
  {
    id: "ACC",
    desc: "path-mode hosting page, Accept JSON",
    host: app,
    path: `/a/${WORLD.hosting.public.slug}`,
    headers: JSON_ACCEPT,
    expect: htmlPage,
  },
  {
    id: "ACC",
    desc: "unknown hosting page, Accept JSON: the 404 page",
    host: publicDomain,
    path: "/nope",
    headers: JSON_ACCEPT,
    expect: (res) => {
      expect(res.status).toBe(404);
      expect(res.headers["content-type"]).toMatch(/^text\/html/);
    },
  },
  {
    id: "ACC",
    desc: "/ without a session, Accept JSON: the entry redirect",
    host: app,
    path: "/",
    headers: JSON_ACCEPT,
    expect: temporaryRedirect("/login"),
  },
  {
    id: "ACC",
    desc: "invitation without a session, Accept JSON: the loader redirect",
    host: app,
    path: "/invitation/unknown",
    headers: JSON_ACCEPT,
    expect: temporaryRedirect("/login?r=%2Finvitation%2Funknown"),
  },
  {
    id: "ACC",
    desc: "app host /api unknown path, Accept JSON, with a session",
    host: app,
    path: "/api/nope",
    headers: JSON_ACCEPT,
    session: true,
    expect: jsonNotFound,
  },
  {
    id: "ACC",
    desc: "custom domain /api unknown path, Accept JSON",
    host: publicDomain,
    path: "/api/nope",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },
  {
    id: "ACC",
    desc: "api host unknown path, Accept image/*",
    host: api,
    path: "/nope",
    headers: { accept: "image/*" },
    expect: jsonNotFound,
  },

  // CORS: the API spec is readable from any origin (as Vercel served Next's)
  ...[app, api].flatMap((host) =>
    ["GET", "HEAD"].map((method): Case => ({
      id: "CORS",
      desc: `${method} /openapi.json`,
      host,
      path: "/openapi.json",
      method,
      expect: (res) => {
        expect(res.status).toBe(200);
        expect(res.headers["access-control-allow-origin"]).toBe("*");
      },
    })),
  ),

  // BLK: the internal hosting subtree is not reachable directly
  {
    id: "BLK",
    desc: "api host /_hosting/*",
    host: api,
    path: "/_hosting/x",
    headers: JSON_ACCEPT,
    expect: jsonNotFound,
  },
  ...[
    "/_hosting/x",
    "/_HOSTING/x",
    "/%5Fhosting/x",
    "/_hosting",
    // the shape of a namespace page
    "/_hosting/documents",
  ].map((path): Case => ({
    id: "BLK",
    desc: "app host internal hosting path: direct 404",
    host: app,
    path,
    headers: HTML,
    expect: pageNotFound,
  })),

  // CSRF (R:SS §8): server functions and /api/rpc/* on every host
  {
    id: "CSRF",
    desc: "RPC, no Origin",
    host: app,
    path: "/api/rpc/x",
    ...post(),
    expect: forbidden,
  },
  {
    id: "CSRF",
    desc: "RPC, same Origin: the procedure answers",
    host: app,
    path: RPC_LIST,
    ...rpcPost({ origin: `http://${app}` }),
    expect: ok,
  },
  {
    id: "CSRF",
    desc: "RPC, Sec-Fetch-Site same-origin: the procedure answers",
    host: app,
    path: RPC_LIST,
    ...rpcPost({ "sec-fetch-site": "same-origin" }),
    expect: ok,
  },
  {
    id: "CSRF",
    desc: "RPC, Sec-Fetch-Site cross-site",
    host: app,
    path: "/api/rpc/x",
    ...post({ "sec-fetch-site": "cross-site" }),
    expect: forbidden,
  },
  {
    id: "CSRF",
    desc: "custom domain RPC, foreign Origin",
    host: publicDomain,
    path: "/api/rpc/x",
    ...post({ origin: "https://evil.example" }),
    expect: forbidden,
  },
  {
    id: "CSRF",
    desc: "custom domain RPC, own Origin: JSON 404 (M-2)",
    host: publicDomain,
    path: RPC_LIST,
    ...rpcPost({ origin: `http://${publicDomain}` }),
    expect: jsonNotFound,
  },
  {
    id: "CSRF",
    desc: "api host /rpc/*, no Origin",
    host: api,
    path: "/rpc/x",
    ...post(),
    expect: forbidden,
  },
  {
    id: "CSRF",
    desc: "public API, API key, no Origin: not checked",
    host: app,
    path: "/api/v1/x",
    ...post(bearer("agentset_e2e_unknown_key")),
    expect: jsonNotFound,
  },
  {
    id: "CSRF",
    desc: "api host public API, no Origin: not checked",
    host: api,
    path: "/v1/x",
    ...post(bearer("agentset_e2e_unknown_key")),
    expect: jsonNotFound,
  },
  {
    id: "CSRF",
    desc: "other /api/* routes, no Origin: not checked",
    host: app,
    path: "/api/chat?n=1",
    ...post(),
    expect: (res) => {
      expect(res.status).toBe(400);
      expect(res.json()).toMatchObject({
        success: false,
        error: { code: "bad_request", message: "Namespace ID is required" },
      });
    },
  },
  {
    id: "CSRF",
    desc: "server function, no Origin",
    host: app,
    path: PING,
    method: "POST",
    expect: forbidden,
  },
  {
    id: "CSRF",
    desc: "server function, Sec-Fetch-Site same-origin: not 403",
    host: app,
    path: PING,
    method: "POST",
    headers: { "sec-fetch-site": "same-origin" },
    expect: pong,
  },
  {
    id: "CSRF",
    desc: "custom domain server function, own Origin: not 403",
    host: publicDomain,
    path: PING,
    method: "POST",
    headers: { origin: `http://${publicDomain}` },
    expect: pong,
  },

  // the RPC scope matches the router: any case, encoded or doubled slashes
  {
    id: "CSRF",
    desc: "RPC path in upper case, no Origin",
    host: app,
    path: "/API/RPC/x",
    ...post(),
    expect: forbidden,
  },
  {
    id: "CSRF",
    desc: "RPC path percent-encoded, no Origin",
    host: app,
    path: "/api/%72pc/x",
    ...post(),
    expect: forbidden,
  },
  {
    id: "CSRF",
    desc: "RPC path with a doubled slash, no Origin",
    host: app,
    path: "/api//rpc/x",
    ...post(),
    expect: forbidden,
  },
  {
    id: "CSRF",
    desc: "api host RPC path in upper case, no Origin",
    host: api,
    path: "/RPC/x",
    ...post(),
    expect: forbidden,
  },
];

test.describe("Start scaffold @start", () => {
  test.skip(target !== "start", "TanStack Start build only");

  let cookie = "";
  test.beforeAll(async () => {
    cookie = (
      await login(WORLD.owner.id, { activeOrganizationId: WORLD.org.id })
    ).header;
  });

  for (const c of CASES) {
    test(`${c.id} ${c.host}${c.path} — ${c.desc}`, async () => {
      const res = await hostRequest(c.host, c.path, {
        method: c.method,
        headers: { ...c.headers, ...(c.session && { cookie }) },
        body: c.body,
      });
      c.expect(res);
    });
  }

  test("server function rejects GET", async () => {
    const res = await hostRequest(app, PING, {
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(res.status).toBe(405);
  });
});
