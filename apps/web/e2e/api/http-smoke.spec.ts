/**
 * HTTP API smoke (replaces an HTTP-mode contract suite): framework-level
 * behaviour of the public API, recorded on Next and replayed on Start, over
 * all 14 paths × both mounts (`/api/v1/*` on the app host, `/v1/*` on the
 * API host). Handler behaviour (bodies, errors, side effects) is pinned by
 * the in-process goldens (packages/api/test/contract). Changed by decision
 * on Start: the M-1 answers to dot segments and malformed escapes (the
 * server's 400s). M-1 (JSON 404) shipped with the oRPC catch-all (L2-05);
 * M-16 (405 + Allow) holds on every API path (L2-06, L2-07) and every
 * hand-written route (health, openapi, robots, sitemap, manifest), which
 * close the file.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Tenant } from "../support/world";
import { HOSTS, region } from "../support/config";
import { webRoot } from "../support/env";
import { expect, test } from "../support/fixtures";
import { bearer, hostRequest } from "../support/http";
import {
  createDocument,
  createIngestJob,
  createTenant,
  getPool,
  uid,
} from "../support/world";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** Path template → methods the route exports (PUT = hidden alias, B-9). */
const PATHS: [string, Method[]][] = [
  ["/v1/namespace", ["GET", "POST"]],
  ["/v1/namespace/{ns}", ["GET", "PATCH", "PUT", "DELETE"]],
  ["/v1/namespace/{ns}/ingest-jobs", ["GET", "POST"]],
  ["/v1/namespace/{ns}/ingest-jobs/{job}", ["GET", "DELETE"]],
  ["/v1/namespace/{ns}/ingest-jobs/{job}/re-ingest", ["POST"]],
  ["/v1/namespace/{ns}/documents", ["GET"]],
  ["/v1/namespace/{ns}/documents/{doc}", ["GET", "DELETE"]],
  ["/v1/namespace/{ns}/documents/{doc}/chunks-download-url", ["POST"]],
  ["/v1/namespace/{ns}/documents/{doc}/file-download-url", ["POST"]],
  ["/v1/namespace/{ns}/search", ["POST"]],
  ["/v1/namespace/{ns}/uploads", ["POST"]],
  ["/v1/namespace/{ns}/uploads/batch", ["POST"]],
  ["/v1/namespace/{ns}/hosting", ["GET", "POST", "PATCH", "PUT", "DELETE"]],
  ["/v1/namespace/{ns}/warm-up", ["POST"]],
];

const MOUNTS = [
  { name: "app host /api/v1", host: HOSTS.app, prefix: "/api" },
  { name: "api host /v1", host: HOSTS.api, prefix: "" },
] as const;

/** M-1: unmatched API paths answer a JSON `not_found` (was Next's HTML 404). */
const NOT_FOUND = {
  success: false,
  error: {
    code: "not_found",
    message: "The requested endpoint does not exist.",
    doc_url: "https://docs.agentset.ai/api-reference/errors#not-found",
  },
};

const ORDER: Method[] = ["PUT", "PATCH", "DELETE", "POST", "GET"];

const allowFor = (methods: Method[]) =>
  [...methods, ...(methods.includes("GET") ? ["HEAD"] : []), "OPTIONS"]
    .sort()
    .join(", ");

/** A tenant with an ingest job + document, so every path resolves. */
const apiTenant = async () => {
  const pool = getPool();
  const tenant = await createTenant(pool, { prefix: "api" });
  const job = `j${uid()}`;
  const doc = `d${uid()}`;
  await createIngestJob(pool, { id: job, namespaceId: tenant.namespaceId });
  await createDocument(pool, {
    id: doc,
    ingestJobId: job,
    namespaceId: tenant.namespaceId,
  });
  return { ...tenant, jobId: job, documentId: doc };
};

const fill = (
  template: string,
  t: Tenant & { jobId: string; documentId: string },
) =>
  template
    .replace("{ns}", `ns_${t.namespaceId}`)
    .replace("{job}", `job_${t.jobId}`)
    .replace("{doc}", `doc_${t.documentId}`);

// raw node:http requests: nothing here is traced (API keys in headers)
test.describe("public API over HTTP @api", () => {
  for (const mount of MOUNTS) {
    test.describe(mount.name, () => {
      test("GET namespaces: envelope, exact content-type, rate-limit headers @smoke", async () => {
        const tenant = await createTenant(getPool(), { prefix: "api" });
        const res = await hostRequest(
          mount.host,
          `${mount.prefix}/v1/namespace`,
          {
            headers: bearer(tenant.apiKey),
          },
        );
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toBe("application/json");
        expect(res.json()).toMatchObject({
          success: true,
          data: [{ id: `ns_${tenant.namespaceId}` }],
        });
        for (const header of [
          "x-ratelimit-limit",
          "x-ratelimit-remaining",
          "x-ratelimit-reset",
          "retry-after",
        ]) {
          expect(res.headers[header], header).toBeDefined();
        }
      });

      test("missing API key → 401 JSON envelope", async () => {
        const res = await hostRequest(
          mount.host,
          `${mount.prefix}/v1/namespace`,
        );
        expect(res.status).toBe(401);
        expect(res.headers["content-type"]).toBe("application/json");
        expect(res.json()).toMatchObject({
          success: false,
          error: { code: "unauthorized" },
        });
      });

      for (const path of ["/v1", "/v1/x", "/v1/namespace/ns_x/nope"]) {
        test(`unknown path ${path}: JSON 404 (M-1) @smoke`, async () => {
          const res = await hostRequest(mount.host, `${mount.prefix}${path}`, {
            headers: { accept: "text/html" },
          });
          expect(res.status).toBe(404);
          expect(res.headers["content-type"]).toBe("application/json");
          expect(res.json()).toEqual(NOT_FOUND);
        });
      }

      for (const method of ["POST", "OPTIONS", "HEAD"] as const) {
        test(`unknown path, ${method}: 404 (M-1)`, async () => {
          const res = await hostRequest(mount.host, `${mount.prefix}/v1/x`, {
            method,
            headers: { "content-type": "application/json" },
            body: method === "POST" ? "{}" : undefined,
          });
          expect(res.status).toBe(404);
          expect(res.headers["content-type"]).toBe("application/json");
          if (method === "HEAD") expect(res.body).toBe("");
          else expect(res.json()).toEqual(NOT_FOUND);
        });
      }

      // M-1: the server rejects a path with dot segments before any route,
      // a 400 with no body (clients resolve them before sending: fetch,
      // curl); Next resolved them (WHATWG URL) before routing
      test("dot segments: 400 before routing", async () => {
        const t = await createTenant(getPool(), { prefix: "api" });
        const res = await hostRequest(
          mount.host,
          `${mount.prefix}/v1/namespace/ns_x/../ns_${t.namespaceId}`,
          { headers: bearer(t.apiKey) },
        );
        expect(res.status).toBe(400);
        expect(res.body).toBe("");
      });

      // M-1: the server's 400 (h3 `Bad Request` JSON) before any route;
      // Next answered a plain-text 500
      test("malformed percent-escape in a path parameter", async () => {
        const t = await createTenant(getPool(), { prefix: "api" });
        const res = await hostRequest(
          mount.host,
          `${mount.prefix}/v1/namespace/ns_%E0%A4%A`,
          { headers: bearer(t.apiKey) },
        );
        expect(res.status).toBe(400);
        expect(res.headers["content-type"]).toBe(
          "application/json; charset=utf-8",
        );
      });

      for (const [template, methods] of PATHS) {
        test.describe(template, () => {
          test("HEAD", async () => {
            const t = await apiTenant();
            const res = await hostRequest(
              mount.host,
              mount.prefix + fill(template, t),
              {
                method: "HEAD",
                headers: bearer(t.apiKey),
              },
            );
            expect(res.body).toBe("");
            if (methods.includes("GET")) {
              // HEAD runs GET without the body; the fresh tenant has no hosting
              const status = template.endsWith("/hosting") ? 404 : 200;
              expect(res.status).toBe(status);
              expect(res.headers["content-type"]).toBe("application/json");
            } else {
              expect(res.status).toBe(405);
            }
          });

          test("OPTIONS + Allow", async () => {
            const t = await apiTenant();
            const res = await hostRequest(
              mount.host,
              mount.prefix + fill(template, t),
              {
                method: "OPTIONS",
                headers: bearer(t.apiKey),
              },
            );
            expect(res.status).toBe(204);
            expect(res.body).toBe("");
            expect(res.headers.allow).toBe(allowFor(methods));
          });

          const unsupported = ORDER.find((m) => !methods.includes(m));
          if (unsupported) {
            test(`unsupported method ${unsupported}`, async () => {
              const t = await apiTenant();
              const res = await hostRequest(
                mount.host,
                mount.prefix + fill(template, t),
                {
                  method: unsupported,
                  headers: {
                    ...bearer(t.apiKey),
                    "content-type": "application/json",
                  },
                  body: "{}",
                },
              );
              // M-16: 405, empty body, Allow
              expect(res.status).toBe(405);
              expect(res.body).toBe("");
              expect(res.headers.allow).toBe(allowFor(methods));
            });
          }

          test("trailing slash", async () => {
            const t = await apiTenant();
            const path = mount.prefix + fill(template, t);
            const res = await hostRequest(mount.host, `${path}/`, {
              headers: bearer(t.apiKey),
            });
            // M-17: 308 to the slashless path on both mounts
            expect(res.status).toBe(308);
            expect(res.headers.location).toBe(path);
          });
        });
      }

      // body-less ops ignore whatever body arrives (GR3)
      const JUNK: [string, Record<string, string>, string][] = [
        ["malformed JSON", { "content-type": "application/json" }, "{not json"],
        ["JSON array", { "content-type": "application/json" }, "[1,2]"],
        ["empty JSON body", { "content-type": "application/json" }, ""],
        ["plain text", { "content-type": "text/plain" }, "garbage"],
        [
          "form data",
          { "content-type": "application/x-www-form-urlencoded" },
          "a=1&b",
        ],
      ];
      for (const [label, headers, body] of JUNK) {
        test(`warm-up ignores a ${label} body`, async () => {
          const t = await apiTenant();
          const res = await hostRequest(
            mount.host,
            `${mount.prefix}/v1/namespace/ns_${t.namespaceId}/warm-up`,
            {
              method: "POST",
              headers: { ...bearer(t.apiKey), ...headers },
              body,
            },
          );
          expect(res.status).toBe(200);
          expect(res.headers["content-type"]).toBe("application/json");
          expect(res.json()).toMatchObject({
            success: true,
            data: { status: true },
          });
        });

        test(`re-ingest ignores a ${label} body`, async () => {
          const t = await apiTenant();
          const res = await hostRequest(
            mount.host,
            `${mount.prefix}/v1/namespace/ns_${t.namespaceId}/ingest-jobs/job_${t.jobId}/re-ingest`,
            {
              method: "POST",
              headers: { ...bearer(t.apiKey), ...headers },
              body,
            },
          );
          expect(res.status).toBe(200);
          expect(res.headers["content-type"]).toBe("application/json");
          expect(res.json()).toMatchObject({
            success: true,
            data: { id: `job_${t.jobId}` },
          });
        });
      }
    });
  }
});

/** Hand-written routes (Start server routes). */
const HAND_WRITTEN = [
  { path: "/api/health", contentType: "application/json" },
  { path: "/openapi.json", contentType: "application/json" },
  { path: "/robots.txt", contentType: "text/plain" },
  { path: "/sitemap.xml", contentType: "application/xml" },
  { path: "/manifest.webmanifest", contentType: "application/manifest+json" },
] as const;

const GET_ALLOW = "GET, HEAD, OPTIONS";

/** The served path on a host: the API host drops the `/api` prefix. */
const servedPath = (host: string, path: string) =>
  host === HOSTS.api ? path.replace(/^\/api\//, "/") : path;

test.describe("hand-written routes @api", () => {
  for (const host of [HOSTS.app, HOSTS.api, HOSTS.publicDomain]) {
    for (const { path, contentType } of HAND_WRITTEN) {
      // custom domains reach `/api/*` as is; there is no `/health` there
      const url = servedPath(host, path);

      test(`${host} GET ${url}: 200 ${contentType}`, async () => {
        const res = await hostRequest(host, url);
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toBe(contentType);
      });

      test(`${host} HEAD ${url}: 200, no body`, async () => {
        const res = await hostRequest(host, url, { method: "HEAD" });
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toBe(contentType);
        expect(res.body).toBe("");
      });

      // M-16: every hand-written route answers every method itself
      test(`${host} OPTIONS ${url}`, async () => {
        const res = await hostRequest(host, url, { method: "OPTIONS" });
        expect(res.status).toBe(204);
        expect(res.body).toBe("");
        expect(res.headers.allow).toBe(GET_ALLOW);
      });

      for (const method of ["POST", "DELETE"] as const) {
        test(`${host} ${method} ${url}: 405`, async () => {
          const res = await hostRequest(host, url, {
            method,
            headers: { "content-type": "application/json" },
            body: method === "POST" ? "{}" : undefined,
          });
          expect(res.status).toBe(405);
          expect(res.body).toBe("");
          expect(res.headers.allow).toBe(GET_ALLOW);
        });
      }
    }
  }

  test("health: healthy, database reached @smoke", async () => {
    const res = await hostRequest(HOSTS.api, "/health");
    expect(res.json()).toMatchObject({ status: "healthy" });
  });

  test("openapi.json: the committed spec of this region, cached a year", async () => {
    const res = await hostRequest(HOSTS.api, "/openapi.json");
    expect(res.headers["cache-control"]).toBe("s-maxage=31536000");
    expect(res.json()).toEqual(
      JSON.parse(
        readFileSync(join(webRoot, "../../openapi", `${region}.json`), "utf8"),
      ),
    );
  });

  test("robots.txt: per host, Next's serialization", async () => {
    const res = await hostRequest(HOSTS.publicDomain, "/robots.txt");
    expect(res.headers["cache-control"]).toBe(
      "public, max-age=0, must-revalidate",
    );
    expect(res.body).toBe(
      `User-Agent: *\nAllow: /\n\nSitemap: https://${HOSTS.publicDomain}/sitemap.xml\n`,
    );
  });

  test("sitemap.xml: the host's root", async () => {
    const res = await hostRequest(HOSTS.publicDomain, "/sitemap.xml");
    expect(res.headers["cache-control"]).toBe(
      "public, max-age=0, must-revalidate",
    );
    const lastmod = /<lastmod>([^<]+)<\/lastmod>/.exec(res.body)?.[1] ?? "";
    expect(new Date(lastmod).toISOString()).toBe(lastmod);
    expect(res.body).toBe(
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
        `<url>\n<loc>https://${HOSTS.publicDomain}</loc>\n<lastmod>${lastmod}</lastmod>\n</url>\n` +
        "</urlset>\n",
    );
  });

  test("manifest.webmanifest: the app manifest", async () => {
    const res = await hostRequest(HOSTS.app, "/manifest.webmanifest");
    expect(res.json()).toMatchObject({
      short_name: "Agentset",
      display: "standalone",
      start_url: "/",
    });
  });
});
