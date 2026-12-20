/**
 * The dashboard's oRPC client (src/lib/orpc.ts): POST to `/api/rpc`, the
 * client context's organization as `x-organization-id` (X-2), errors
 * branched on their code.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requests: Request[] = [];
let reply: () => Response;

const rpcResponse = (status: number, json: unknown) =>
  new Response(JSON.stringify({ json, meta: [] }), {
    status,
    headers: { "content-type": "application/json" },
  });

const load = () => import("@/lib/orpc");

beforeEach(() => {
  vi.resetModules();
  requests.length = 0;
  reply = () => rpcResponse(200, []);
  vi.doMock("@/lib/utils", () => ({
    getBaseUrl: () => "http://localhost:3000",
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(new Request(input, init));
      return Promise.resolve(reply());
    }),
  );
});

afterEach(() => {
  vi.doUnmock("@/lib/utils");
  vi.unstubAllGlobals();
});

describe("orpc client", () => {
  it("POSTs to /api/rpc/<key path> with the organization header", async () => {
    const { orpcClient } = await load();
    await orpcClient.public.namespaces.list(undefined, {
      context: { organizationId: "org_acme" },
    });

    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request?.method).toBe("POST");
    expect(request?.url).toBe(
      "http://localhost:3000/api/rpc/public/namespaces/list",
    );
    expect(request?.headers.get("x-organization-id")).toBe("org_acme");
  });

  it("sends no organization header without one in the context", async () => {
    const { orpcClient } = await load();
    await orpcClient.public.namespaces.list();

    expect(requests[0]?.headers.has("x-organization-id")).toBe(false);
  });

  it("POSTs queries too, input in the body", async () => {
    const { orpcClient } = await load();
    reply = () =>
      rpcResponse(200, {
        data: [],
        pagination: { hasMore: false, nextCursor: null, prevCursor: null },
      });
    await orpcClient.public.documents.list({ namespaceId: "ns_abc" });

    const [request] = requests;
    expect(request?.method).toBe("POST");
    expect(new URL(request!.url).search).toBe("");
    expect(await request?.json()).toEqual({ json: { namespaceId: "ns_abc" } });
  });

  it("keeps the client context out of query keys", async () => {
    const { orpc } = await load();
    const options = (organizationId: string) =>
      orpc.public.namespaces.list.queryOptions({
        context: { organizationId },
      }).queryKey;

    expect(options("org_a")).toEqual(options("org_b"));
  });
});

describe("isORPCErrorCode", () => {
  it("matches an API error by its code", async () => {
    const { orpcClient, isORPCErrorCode } = await load();
    reply = () =>
      rpcResponse(404, {
        defined: false,
        code: "not_found",
        status: 404,
        message: "Namespace not found",
        data: {
          doc_url: "https://docs.agentset.ai/api-reference/errors#not-found",
        },
      });
    const error = await orpcClient.public.namespaces
      .get({ namespaceId: "ns_missing" })
      .catch((e: unknown) => e);

    expect(isORPCErrorCode(error, "not_found")).toBe(true);
    expect(isORPCErrorCode(error, "forbidden", "not_found")).toBe(true);
    expect(isORPCErrorCode(error, "forbidden")).toBe(false);
  });

  it("matches nothing that is not an oRPC error", async () => {
    const { isORPCErrorCode } = await load();
    expect(isORPCErrorCode({ code: "not_found" }, "not_found")).toBe(false);
    expect(isORPCErrorCode(new Error("not_found"), "not_found")).toBe(false);
    expect(isORPCErrorCode(undefined, "not_found")).toBe(false);
  });
});
