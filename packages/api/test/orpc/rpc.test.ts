/**
 * The RPC transport (dashboard) over the same procedures as REST: app
 * hosts, POST and same-origin requests only (M-2), session principals
 * only, raw outputs with native Dates, legacy error codes, the
 * principal-aware mappers (S-4, S-8) and the role check (meta.minRole).
 * The 12 RPC cases of the compatibility spike (orpc-spike-v1) are ported
 * as R1–R11.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { UserAlias } from "./fake";
import type { Boundary } from "./harness";
import * as fake from "./fake";
import { loadBoundary, unmockBoundary } from "./harness";

const NS = "ns_nsA";
const DOC_URL = "https://docs.agentset.ai/api-reference/errors#";

const legacyError = (code: string, status: number, message: string) => ({
  code,
  status,
  message,
  data: { doc_url: DOC_URL + code.replaceAll("_", "-") },
});

interface RawCall {
  /** Default: the app host. */
  host?: string;
  method?: string;
  /** Default: a same-origin page's `Sec-Fetch-Site`. */
  headers?: Record<string, string>;
  body?: string;
}

/** A raw request to the RPC mount, as a browser on `host` sends it. */
const call = (
  b: Boundary,
  path: string,
  {
    host = fake.APP_HOST,
    method = "POST",
    headers = fake.SAME_ORIGIN,
    body,
  }: RawCall,
) =>
  b.handleRpc(
    new Request(`http://${host}/api/rpc${path}`, {
      method,
      headers: { host, "content-type": "application/json", ...headers },
      body,
    }),
    { getSession: () => fake.sessionFromHeaders(new Headers(headers)) },
  );

/** A request body of the RPC wire format. */
const rpcBody = (input: unknown) => JSON.stringify({ json: input });

describe("RPC transport", () => {
  let b: Boundary;
  const as = (user: UserAlias, headers: Record<string, string> = {}) =>
    b.rpcClient({ ...fake.sessionCookie(user), ...headers });

  beforeAll(async () => {
    b = await loadBoundary("us");
  });
  afterAll(unmockBoundary);
  beforeEach(() => {
    fake.resetState();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("returns raw outputs with native Dates (no envelope)", async () => {
    const page = await as("member").public.documents.list({ namespaceId: NS });

    expect(page.data.map((d) => d.id)).toEqual([
      "doc_d5",
      "doc_d4",
      "doc_d3",
      "doc_d2",
      "doc_d1",
    ]);
    const d1 = page.data.find((d) => d.id === "doc_d1")!;
    expect(d1.createdAt).toBeInstanceOf(Date);
    expect(d1.completedAt?.toISOString()).toBe("2025-02-01T10:05:00.123Z");
    expect(page.pagination).toMatchObject({ hasMore: false, nextCursor: null });
  });

  it("takes array inputs as they are", async () => {
    const page = await as("member").public.documents.list({
      namespaceId: NS,
      statuses: ["FAILED"],
    });

    expect(page.data.map((d) => d.id)).toEqual(["doc_d4", "doc_d2"]);
  });

  it("sends Dates in the RPC meta", async () => {
    const response = await call(b, "/public/documents/list", {
      headers: { ...fake.SAME_ORIGIN, ...fake.sessionCookie("member") },
      body: rpcBody({ namespaceId: NS }),
    });
    const body = (await response.json()) as {
      json: { data: { completedAt: string | null }[] };
      meta: unknown[];
    };

    expect(response.status).toBe(200);
    expect(body.json.data[4]?.completedAt).toBe("2025-02-01T10:05:00.123Z");
    expect(body.meta).toContainEqual([1, "data", 4, "completedAt"]);
  });

  it("creates an ingest job as a member", async () => {
    const job = await as("member").public.ingestJobs.create({
      namespaceId: NS,
      payload: { type: "TEXT", text: "hello" },
    });

    expect(job).toMatchObject({
      id: "job_jnew",
      namespaceId: NS,
      status: "QUEUED",
      createdAt: fake.NEW_JOB_CREATED_AT,
    });
  });

  it("validates the input with the legacy 422", async () => {
    await expect(
      as("admin").public.namespaces.update({
        namespaceId: NS,
        name: 1 as unknown as string,
      }),
    ).rejects.toMatchObject({
      code: "unprocessable_entity",
      status: 422,
      data: {
        doc_url: `${DOC_URL}unprocessable-entity`,
      },
    });
  });

  describe("principals", () => {
    it("rejects a call without a session", async () => {
      await expect(
        b.rpcClient().public.documents.list({ namespaceId: NS }),
      ).rejects.toMatchObject(legacyError("unauthorized", 401, "Unauthorized"));
    });

    it("ignores API keys", async () => {
      await expect(
        b
          .rpcClient({ authorization: "Bearer agentset_prokey" })
          .public.documents.list({ namespaceId: NS }),
      ).rejects.toMatchObject(legacyError("unauthorized", 401, "Unauthorized"));
    });

    it.each([
      ["a non-member", "outsider", NS],
      ["another organization's namespace", "member", "ns_nsOther"],
      ["a DELETING namespace", "owner", "ns_nsDel"],
      ["a missing namespace", "owner", "ns_missing"],
    ] as const)("answers 404 for %s", async (_, user, namespaceId) => {
      await expect(
        as(user).public.documents.list({ namespaceId }),
      ).rejects.toMatchObject(
        legacyError("not_found", 404, "Namespace not found"),
      );
    });

    it("scopes organization-level procedures by x-organization-id", async () => {
      await expect(as("member").public.namespaces.list()).rejects.toMatchObject(
        legacyError("bad_request", 400, "Missing organization"),
      );
      await expect(
        as("outsider", {
          "x-organization-id": "org_cpro1",
        }).public.namespaces.list(),
      ).rejects.toMatchObject(
        legacyError("not_found", 404, "Organization not found"),
      );

      const list = await as("member", {
        "x-organization-id": "org_cpro1",
      }).public.namespaces.list();
      expect(list.map((n) => n.id)).toEqual(["ns_nsA", "ns_nsDel"]);
    });
  });

  describe("roles (meta.minRole)", () => {
    it("forbids a member to delete a namespace", async () => {
      await expect(
        as("member").public.namespaces.delete({ namespaceId: NS }),
      ).rejects.toMatchObject(
        legacyError(
          "forbidden",
          403,
          "You don't have permission to do this in this organization.",
        ),
      );
      expect(fake.state.namespaces.find((n) => n.id === "nsA")?.status).toBe(
        "ACTIVE",
      );
    });

    it.each(["admin", "owner"] as const)(
      "lets an %s delete a namespace",
      async (user) => {
        const deleted = await as(user).public.namespaces.delete({
          namespaceId: NS,
        });
        expect(deleted).toMatchObject({ id: NS });
        expect(fake.state.namespaces.find((n) => n.id === "nsA")?.status).toBe(
          "DELETING",
        );
      },
    );

    it("lets an admin replace a namespace (PUT alias)", async () => {
      const updated = await as("admin").public.namespaces.updatePut({
        namespaceId: NS,
        name: "Renamed",
      });
      expect(updated).toMatchObject({ id: NS, name: "Renamed" });
    });

    it("checks the role before the input", async () => {
      await expect(
        as("member").public.namespaces.update({
          namespaceId: NS,
          name: 1 as unknown as string,
        }),
      ).rejects.toMatchObject({ code: "forbidden", status: 403 });
    });

    it("forbids a member the PUT alias too", async () => {
      await expect(
        as("member").public.namespaces.updatePut({
          namespaceId: NS,
          name: "Renamed",
        }),
      ).rejects.toMatchObject({ code: "forbidden", status: 403 });
    });
  });

  describe("secrets", () => {
    it("masks provider credentials for every session (S-4)", async () => {
      for (const user of ["member", "admin", "owner"] as const) {
        const ns = await as(user).public.namespaces.get({ namespaceId: NS });
        expect(ns.embeddingConfig).toMatchObject({ apiKey: "••••0001" });
        expect(JSON.stringify(ns)).not.toContain(fake.PROVIDER_KEY);
      }
    });

    it("masks CRAWL header values for members (S-8)", async () => {
      const job = await as("member").public.ingestJobs.get({
        namespaceId: NS,
        jobId: "job_jcrawl",
      });

      expect(job.payload).toMatchObject({
        type: "CRAWL",
        headers: { Authorization: "••••0001", "X-Short": "••••" },
      });
      expect(JSON.stringify(job)).not.toContain(fake.CRAWL_SECRET);
    });

    it.each(["admin", "owner"] as const)(
      "shows CRAWL header values to an %s",
      async (user) => {
        const job = await as(user).public.ingestJobs.get({
          namespaceId: NS,
          jobId: "job_jcrawl",
        });
        expect(job.payload).toMatchObject({
          headers: { Authorization: fake.CRAWL_SECRET, "X-Short": "abc" },
        });
      },
    );
  });

  describe("internal procedures", () => {
    it("serves internal procedures", async () => {
      await expect(as("member").internal.ping()).resolves.toBe("pong");
    });

    it("scopes internal procedures by meta.scope, never by the input", async () => {
      const member = as("member", { "x-organization-id": "org_cpro1" });

      // a namespaceId the caller adds doesn't make it namespace-scoped
      await expect(
        member.internal.organizationScoped({ namespaceId: "ns_nsOther" }),
      ).resolves.toEqual({ organizationId: "cpro1", namespaceId: null });
      await expect(
        member.internal.namespaceScoped({ namespaceId: NS }),
      ).resolves.toEqual({ organizationId: "cpro1", namespaceId: "nsA" });
      // nor does leaving it out make a namespace procedure organization-scoped
      await expect(
        member.internal.namespaceScoped({} as { namespaceId: string }),
      ).rejects.toMatchObject(
        legacyError("bad_request", 400, "Invalid namespace ID."),
      );
    });

    it("never serve an API key, whatever transport mounts them", async () => {
      const procedure = b.router.internal.organizationScoped;
      const failure = await b
        .callProcedure(
          procedure,
          {},
          {
            context: {
              transport: "rest",
              allowedAuth: ["apiKey", "session"],
              getSession: () => Promise.resolve(null),
              reqHeaders: new Headers({
                authorization: "Bearer agentset_prokey",
                "x-organization-id": "org_cpro1",
              }),
              requestLog: {},
            },
          },
        )
        .catch((error: unknown) => error);

      expect(failure).toMatchObject({ code: "unauthorized" });
    });
  });

  describe("errors", () => {
    it("answers an unknown error with the generic 500 (RT-S9)", async () => {
      const failure = await as("member")
        .public.ingestJobs.create({
          namespaceId: NS,
          payload: { type: "TEXT", text: fake.UNKNOWN_ERROR_TEXT },
        })
        .catch((error: unknown) => error);

      expect(failure).toMatchObject(
        legacyError(
          "internal_server_error",
          500,
          "An internal server error occurred. Please contact our support if the problem persists.",
        ),
      );
      expect(JSON.stringify(failure)).not.toContain(fake.LEAK_MARKER);
      expect(String(failure)).not.toContain(fake.LEAK_MARKER);
    });

    it("answers a provider the region lacks with 400 bad_request", async () => {
      const failure = await as("member")
        .public.ingestJobs.create({
          namespaceId: NS,
          payload: { type: "TEXT", text: fake.UNAVAILABLE_PROVIDER_TEXT },
        })
        .catch((error: unknown) => error);

      expect(failure).toMatchObject(
        legacyError("bad_request", 400, fake.UNAVAILABLE_PROVIDER_MESSAGE),
      );
    });
  });

  describe("spike cases (orpc-spike-v1; R8 now 404)", () => {
    it("R1: documents.list returns the raw page with Dates, no envelope", async () => {
      const page = await as("member").public.documents.list({
        namespaceId: NS,
        perPage: 2,
      });

      expect(page).not.toHaveProperty("success");
      expect(page.data[0]?.createdAt).toEqual(
        new Date("2025-02-05T10:00:00.000Z"),
      );
      expect(page.data[0]?.completedAt).toBeNull();
      expect(page.data[1]?.createdAt).toBeInstanceOf(Date);
      expect(page.pagination.hasMore).toBe(true);
      expect(typeof page.pagination.nextCursor).toBe("string");
    });

    it("R1b: milliseconds survive; an array takes the CSV input as is", async () => {
      const page = await as("member").public.documents.list({
        namespaceId: NS,
        statuses: ["COMPLETED"],
      });
      const d1 = page.data.find((d) => d.id === "doc_d1");

      expect(d1?.completedAt).toBeInstanceOf(Date);
      expect(d1?.completedAt?.toISOString()).toBe("2025-02-01T10:05:00.123Z");
    });

    it("R2: ingestJobs.create returns a Date and the defaults", async () => {
      const job = await as("member").public.ingestJobs.create({
        namespaceId: NS,
        payload: { type: "TEXT", text: "hi" },
      });

      expect(job.id).toBe("job_jnew");
      expect(job.externalId).toBeNull();
      expect(job.createdAt).toBeInstanceOf(Date);
      expect(job.createdAt.getTime()).toBe(fake.NEW_JOB_CREATED_AT.getTime());
    });

    it("R3: hosting.update returns a Date and the output transforms", async () => {
      const hosting = await as("admin").public.hosting.update({
        namespaceId: NS,
        title: "Via RPC",
      });

      expect(hosting.title).toBe("Via RPC");
      expect(hosting.updatedAt).toEqual(fake.HOSTING_UPDATED_AT);
      expect(hosting.rerankConfig).toEqual({
        model: "cohere:rerank-v4.0-pro",
        limit: 15,
      });
    });

    it("R4: namespaces.delete returns the namespace (B-1), masked", async () => {
      const deleted = await as("admin").public.namespaces.delete({
        namespaceId: NS,
      });

      expect(deleted).toMatchObject({ id: NS });
      expect(deleted.createdAt).toBeInstanceOf(Date);
      expect(fake.state.namespaces.find((n) => n.id === "nsA")?.status).toBe(
        "DELETING",
      );
      expect(JSON.stringify(deleted)).not.toContain(fake.PROVIDER_KEY);
    });

    it("R5: a validation error is the legacy 422 with the zod message", async () => {
      await expect(
        as("member").public.ingestJobs.create({
          namespaceId: NS,
          payload: { type: "TEXT", text: "x" },
          config: { chunkSize: 1 },
        }),
      ).rejects.toMatchObject(
        legacyError(
          "unprocessable_entity",
          422,
          "too_small: config.chunkSize: Too small: expected number to be >=32",
        ),
      );
    });

    it("R6: no session → 401", async () => {
      await expect(
        b.rpcClient().public.documents.list({ namespaceId: NS }),
      ).rejects.toMatchObject(legacyError("unauthorized", 401, "Unauthorized"));
    });

    it("R7: an API key is no credential on RPC → 401", async () => {
      await expect(
        b
          .rpcClient({ authorization: "Bearer agentset_prokey" })
          .public.documents.list({ namespaceId: NS }),
      ).rejects.toMatchObject(legacyError("unauthorized", 401, "Unauthorized"));
    });

    it("R8: another organization's namespace → 404 (the spike had 401)", async () => {
      await expect(
        as("member").public.documents.list({ namespaceId: "ns_nsOther" }),
      ).rejects.toMatchObject(
        legacyError("not_found", 404, "Namespace not found"),
      );
    });

    it("R9: REST takes no session cookie → 401 invalid API key", async () => {
      const response = await b.handleRest(
        new Request(`http://localhost:3000/api/v1/namespace/${NS}/documents`, {
          headers: fake.sessionCookie("member"),
        }),
      );

      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({
        success: false,
        error: {
          code: "unauthorized",
          message: "Unauthorized: Invalid API key.",
        },
      });
    });

    it("R10: the wire format is the RPC serializer's json + Date meta only", async () => {
      const response = await call(b, "/public/documents/list", {
        headers: { ...fake.SAME_ORIGIN, ...fake.sessionCookie("member") },
        body: rpcBody({ namespaceId: NS, perPage: 1 }),
      });
      const body = (await response.json()) as Record<string, unknown>;

      expect(response.status).toBe(200);
      expect(Object.keys(body).sort()).toEqual(["json", "meta"]);
      expect(body.meta).toContainEqual([1, "data", 0, "createdAt"]);
    });

    it("R11: the hidden PUT alias is callable over RPC", async () => {
      const hosting = await as("admin").public.hosting.updatePut({
        namespaceId: NS,
        title: "alias",
      });
      expect(hosting.title).toBe("alias");
    });
  });

  describe("the mount: app hosts, POST, same origin", () => {
    const listBody = rpcBody({ namespaceId: NS });
    const member = (headers: Record<string, string> = fake.SAME_ORIGIN) => ({
      ...headers,
      ...fake.sessionCookie("member"),
    });

    it("serves a same-origin POST on the app host", async () => {
      const response = await call(b, "/public/documents/list", {
        headers: member(),
        body: listBody,
      });
      expect(response.status).toBe(200);
    });

    it.each([
      ["the API host", "api.localhost:3000"],
      ["a custom domain", "docs.example.test"],
      ["a custom domain on the app host's port", "acme.localhost:3000"],
    ])(
      "answers a JSON 404 on %s, signed in and same-origin (M-2)",
      async (_, host) => {
        const response = await call(b, "/public/documents/list", {
          host,
          headers: member(),
          body: listBody,
        });

        expect(response.status).toBe(404);
        expect(response.headers.get("content-type")).toBe("application/json");
        expect(await response.json()).toMatchObject({
          success: false,
          error: { code: "not_found" },
        });
      },
    );

    it("checks the host before the method", async () => {
      const response = await call(b, "/public/documents/list", {
        host: "api.localhost:3000",
        method: "GET",
        headers: member(),
      });
      expect(response.status).toBe(404);
    });

    it("answers anything but POST with 405 + Allow: POST", async () => {
      for (const method of ["GET", "PUT", "DELETE", "OPTIONS"]) {
        const response = await call(b, "/public/documents/list", {
          method,
          headers: member(),
        });
        expect(response.status).toBe(405);
        expect(response.headers.get("allow")).toBe("POST");
        expect(await response.text()).toBe("");
      }
    });

    it.each([
      ["Sec-Fetch-Site cross-site", { "sec-fetch-site": "cross-site" }],
      ["Sec-Fetch-Site same-site", { "sec-fetch-site": "same-site" }],
      ["Sec-Fetch-Site none", { "sec-fetch-site": "none" }],
      [
        "Sec-Fetch-Site cross-site with a same Origin",
        { "sec-fetch-site": "cross-site", origin: "http://localhost:3000" },
      ],
      ["a foreign Origin", { origin: "https://evil.example" }],
      ["a sibling host's Origin", { origin: "http://api.localhost:3000" }],
      ["another scheme's Origin", { origin: "https://localhost:3000" }],
      ["Origin null", { origin: "null" }],
      ["a foreign Referer", { referer: "https://evil.example/page" }],
      ["no Origin, Referer or Sec-Fetch-Site", {}],
    ])("rejects %s with 403", async (_, headers) => {
      const response = await call(b, "/public/documents/list", {
        headers: member(headers),
        body: listBody,
      });

      expect(response.status).toBe(403);
      expect(await response.text()).toBe("Forbidden");
    });

    it.each([
      ["Sec-Fetch-Site same-origin", { "sec-fetch-site": "same-origin" }],
      ["the same Origin", { origin: "http://localhost:3000" }],
      [
        "the same Origin, host in upper case",
        { origin: "http://LOCALHOST:3000" },
      ],
      ["a same-origin Referer", { referer: "http://localhost:3000/acme/ns" }],
    ])("accepts %s", async (_, headers) => {
      const response = await call(b, "/public/documents/list", {
        headers: member(headers),
        body: listBody,
      });
      expect(response.status).toBe(200);
    });

    it("rejects a cross-origin request before it reads the session", async () => {
      const getSession = vi.fn(() => fake.sessionFromHeaders(new Headers()));
      const response = await b.handleRpc(
        new Request("http://localhost:3000/api/rpc/public/documents/list", {
          method: "POST",
          headers: {
            host: fake.APP_HOST,
            origin: "https://evil.example",
            ...fake.sessionCookie("member"),
          },
          body: listBody,
        }),
        { getSession },
      );

      expect(response.status).toBe(403);
      expect(getSession).not.toHaveBeenCalled();
    });

    it("answers an unknown procedure with a JSON 404", async () => {
      const response = await call(b, "/public/nope", {
        headers: member(),
        body: rpcBody({}),
      });
      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(await response.json()).toMatchObject({
        success: false,
        error: { code: "not_found" },
      });
    });
  });
});
