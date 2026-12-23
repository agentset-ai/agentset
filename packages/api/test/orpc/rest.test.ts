/**
 * The REST boundary of the public API (OpenAPIHandler + legacy interceptors +
 * the mount) against the fake backend: the compatibility spike's REST suite
 * (./rest-cases.ts), replayed on both mounts (`/api/v1/*` on the app host,
 * `/v1/*` on the API host).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { Boundary } from "./harness";
import * as fake from "./fake";
import { loadBoundary, unmockBoundary } from "./harness";
import {
  ALL_DOCS,
  CASES,
  DOCS,
  failedChecks,
  MOUNTS,
  NOT_FOUND,
  NS,
  PRO,
  urlFor,
} from "./rest-cases";

describe("REST boundary", () => {
  let b: Boundary;

  beforeAll(async () => {
    b = await loadBoundary("us");
  });
  afterAll(unmockBoundary);
  beforeEach(fake.resetState);

  it("has unique case ids", () => {
    const ids = CASES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  for (const mount of MOUNTS) {
    describe(`mount ${mount}`, () => {
      it.each(CASES.map((c) => [`${c.id} ${c.title}`, c] as const))(
        "%s",
        async (_, c) => {
          const { failed, expected, actual } = await failedChecks(
            b,
            b.handleRest,
            c,
            mount,
          );
          expect({ failed, actual }).toEqual({
            failed: [],
            actual: expect.objectContaining({
              status: expected.status,
              body: expected.body,
            }) as unknown,
          });
        },
      );
    });
  }

  describe("prefix from the pathname, never from the Host", () => {
    const list = (url: string) =>
      b.handleRest(new Request(url, { headers: PRO }));

    it.each([
      [
        "Next: API host, rewritten to /api/v1",
        "http://api.localhost:3000/api/v1/namespace/nsA/documents",
      ],
      [
        "Start: API host, original /v1",
        "http://api.localhost:3000/v1/namespace/nsA/documents",
      ],
      [
        "app host /api/v1",
        "http://localhost:3000/api/v1/namespace/nsA/documents",
      ],
      [
        "custom domain /api/v1",
        "http://docs.example.test/api/v1/namespace/nsA/documents",
      ],
      [
        "app host without /api (Start-style path)",
        "http://localhost:3000/v1/namespace/nsA/documents",
      ],
    ])("%s", async (_, url) => {
      const response = await list(url);
      expect(response.status).toBe(200);
      expect(await response.text()).toBe(ALL_DOCS(b).body);
    });

    it.each([
      [
        "/api/api/v1 (prefix stripped once)",
        "http://api.localhost:3000/api/api/v1/namespace/nsA/documents",
      ],
      ["/apiv1", "http://localhost:3000/apiv1/namespace/nsA/documents"],
      ["/api without /v1", "http://localhost:3000/api/namespace/nsA/documents"],
    ])("%s: JSON 404", async (_, url) => {
      const response = await list(url);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(NOT_FOUND);
    });
  });

  describe("PostHog api_request", () => {
    it("is sent for a successful API-key call, with the legacy route name and ids", async () => {
      await b.handleRest(
        new Request(urlFor("root", `${DOCS}?perPage=1`), {
          headers: { ...PRO, "x-tenant-id": "t1" },
        }),
      );
      expect(fake.state.events).toHaveLength(1);
      const [event, { routeName, organization, request }, properties] = fake
        .state.events[0] as [
        string,
        { routeName: string; organization: { id: string }; request: Request },
        Record<string, unknown>,
      ];
      expect(event).toBe("api_request");
      expect(routeName).toBe("GET /v1/namespace/[namespaceId]/documents");
      expect(organization.id).toBe("cpro1");
      expect(request.method).toBe("GET");
      expect(properties).toEqual({ namespaceId: "nsA", tenantId: "t1" });
    });

    it("records a HEAD call as HEAD, as Next ran GET with the HEAD request", async () => {
      const response = await b.handleRest(
        new Request(urlFor("api", DOCS), { method: "HEAD", headers: PRO }),
      );
      expect(response.status).toBe(200);
      expect(fake.state.events).toHaveLength(1);
      const [, { routeName, request }] = fake.state.events[0] as [
        string,
        { routeName: string; request: Request },
      ];
      expect(routeName).toBe("GET /v1/namespace/[namespaceId]/documents");
      expect(request.method).toBe("HEAD");
    });

    // Next logged the URL its proxy rewrote API host paths to
    it.each([
      ["Start: API host /v1", urlFor("root", DOCS)],
      [
        "Next: API host rewritten to /api/v1",
        urlFor("api", DOCS).replace("localhost", "api.localhost"),
      ],
      ["app host /api/v1", urlFor("api", DOCS)],
      ["custom domain /api/v1", `http://docs.example.test/api${DOCS}`],
    ])("logs the /api/v1 pathname: %s", async (_, url) => {
      await b.handleRest(new Request(url, { headers: PRO }));
      const [, { pathname, request }] = fake.state.events[0] as [
        string,
        { pathname?: string; request: Request },
      ];
      // what logServerEvent logs: the given pathname, else the request's
      expect(pathname ?? new URL(request.url).pathname).toBe(`/api${DOCS}`);
    });

    it("carries no namespace on organization-level procedures", async () => {
      await b.handleRest(
        new Request(urlFor("api", "/v1/namespace"), { headers: PRO }),
      );
      const [, { routeName }, properties] = fake.state.events[0] as [
        string,
        { routeName: string },
        Record<string, unknown>,
      ];
      expect(routeName).toBe("GET /v1/namespace");
      expect(properties).toEqual({ tenantId: undefined });
    });

    it.each([
      ["a failed call", DOCS, { "x-tenant-id": "!!" }],
      ["an unknown path", "/v1/nope", {}],
    ])("is not sent for %s", async (_, path, headers) => {
      await b.handleRest(
        new Request(urlFor("api", path), { headers: { ...PRO, ...headers } }),
      );
      expect(fake.state.events).toEqual([]);
    });
  });

  it("returns namespace configs in display form", async () => {
    const response = await b.handleRest(
      new Request(urlFor("api", NS), { headers: PRO }),
    );
    const text = await response.text();
    expect(text).not.toContain(fake.PROVIDER_KEY);
    const { data } = JSON.parse(text) as {
      data: { embeddingConfig: Record<string, unknown> };
    };
    expect(data.embeddingConfig).toEqual({
      provider: "OPENAI",
      model: "text-embedding-3-large",
      apiKey: "••••0001",
    });
  });

  it("returns CRAWL header values to API keys", async () => {
    const response = await b.handleRest(
      new Request(urlFor("api", `${NS}/ingest-jobs/job_jcrawl`), {
        headers: PRO,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(fake.CRAWL_SECRET);
  });
});
