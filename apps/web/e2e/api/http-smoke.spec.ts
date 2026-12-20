/**
 * HTTP API smoke (replaces an HTTP-mode contract suite): framework-level
 * behaviour of the public API as served today by Next, over all 14 paths ×
 * both mounts (`/api/v1/*` on the app host, `/v1/*` on the API host).
 * Handler behaviour (bodies, errors, side effects) is pinned by the
 * in-process goldens (test/contract). The same table replays on Start from
 * L3-04/L3-05; expected diffs there are M-16 (405 + Allow) and M-17 (API
 * trailing slash) only, listed in `LEGACY` below. M-1 (JSON 404) shipped
 * with the oRPC catch-all (`/api/v1/[[...rest]]`, L2-05); M-16 applies on
 * the paths the catch-all serves (`ORPC_PATHS`).
 */
import type { Tenant } from "../support/world";
import { HOSTS } from "../support/config";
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

/** Served by the oRPC catch-all since their route files went (L2-06); L2-07 moves the rest. */
const ORPC_PATHS = new Set([
  "/v1/namespace",
  "/v1/namespace/{ns}",
  "/v1/namespace/{ns}/search",
  "/v1/namespace/{ns}/warm-up",
]);

const MOUNTS = [
  { name: "app host /api/v1", host: HOSTS.app, prefix: "/api" },
  { name: "api host /v1", host: HOSTS.api, prefix: "" },
] as const;

/** Next behaviour on legacy route files that later targets change (by decision id). */
const LEGACY = {
  /** M-16: 405 has an empty body and no Allow header on legacy route files */
  unsupportedMethod: { status: 405, body: "", allow: undefined },
  /** M-17: trailing slash → 308 to the slashless path on both mounts */
  trailingSlash: { status: 308 },
  /**
   * Next rejects a malformed percent-escape in the path before any handler
   * runs: a plain-text 500, no envelope (pre-existing). L3-05 decides the
   * Start answer (M-1).
   */
  malformedEscape: { status: 500, contentType: "text/plain" },
};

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

      // M-1 note: the catch-all resolves dot segments (WHATWG URL) before
      // routing; legacy Next answered its HTML 404 on the app host
      test("dot segments resolve before routing", async () => {
        const t = await createTenant(getPool(), { prefix: "api" });
        const res = await hostRequest(
          mount.host,
          `${mount.prefix}/v1/namespace/ns_x/../ns_${t.namespaceId}`,
          { headers: bearer(t.apiKey) },
        );
        expect(res.status).toBe(200);
        expect(res.headers["content-type"]).toBe("application/json");
        expect(res.json()).toMatchObject({
          success: true,
          data: { id: `ns_${t.namespaceId}` },
        });
      });

      test("malformed percent-escape in a path parameter", async () => {
        const t = await createTenant(getPool(), { prefix: "api" });
        const res = await hostRequest(
          mount.host,
          `${mount.prefix}/v1/namespace/ns_%E0%A4%A`,
          { headers: bearer(t.apiKey) },
        );
        expect(res.status).toBe(LEGACY.malformedEscape.status);
        expect(res.headers["content-type"]).toBe(
          LEGACY.malformedEscape.contentType,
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
          // M-16 on the oRPC catch-all: 405, empty body, Allow
          const expected = ORPC_PATHS.has(template)
            ? { status: 405, body: "", allow: allowFor(methods) }
            : LEGACY.unsupportedMethod;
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
              expect(res.status).toBe(expected.status);
              expect(res.body).toBe(expected.body);
              expect(res.headers.allow).toBe(expected.allow);
            });
          }

          test("trailing slash", async () => {
            const t = await apiTenant();
            const path = mount.prefix + fill(template, t);
            const res = await hostRequest(mount.host, `${path}/`, {
              headers: bearer(t.apiKey),
            });
            expect(res.status).toBe(LEGACY.trailingSlash.status);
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
