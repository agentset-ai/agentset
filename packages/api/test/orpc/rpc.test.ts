/**
 * The RPC transport (dashboard) over the same procedures as REST: session
 * principals only, raw outputs with native Dates, legacy error codes, the
 * principal-aware mappers (S-4, S-8) and the role check (meta.minRole).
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

const call = (
  b: Boundary,
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
) =>
  b.handleRpc(
    new Request(`http://localhost:3000/api/rpc${path}`, {
      method: init.method ?? "POST",
      headers: { "content-type": "application/json", ...init.headers },
      body: init.body,
    }),
    { getSession: () => fake.sessionFromHeaders(new Headers(init.headers)) },
  );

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

  it("sends Dates in the RPC meta, not as superjson", async () => {
    const response = await call(b, "/public/documents/list", {
      headers: fake.sessionCookie("member"),
      body: JSON.stringify({ json: { namespaceId: NS } }),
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

  describe("the mount", () => {
    it("answers anything but POST with 405 + Allow: POST", async () => {
      const response = await call(b, "/public/documents/list", {
        method: "GET",
        headers: fake.sessionCookie("member"),
      });
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("POST");
      expect(await response.text()).toBe("");
    });

    it("answers an unknown procedure with a JSON 404", async () => {
      const response = await call(b, "/public/nope", {
        headers: fake.sessionCookie("member"),
        body: JSON.stringify({ json: {} }),
      });
      expect(response.status).toBe(404);
      expect(response.headers.get("content-type")).toBe("application/json");
      expect(await response.json()).toMatchObject({
        success: false,
        error: { code: "not_found" },
      });
    });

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
  });
});
