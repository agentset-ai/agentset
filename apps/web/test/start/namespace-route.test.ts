/**
 * The namespace pages' route loader (`_dashboard/$slug/$namespaceSlug`):
 * the namespace is in the query cache, under useNamespace()'s key, before
 * any page renders; one it can't load is the whole-page 404 (the root
 * route's not-found), as DashboardPageWrapper's `notFound()` on Next.
 */
import { QueryClient } from "@tanstack/react-query";
import { isNotFound, rootRouteId } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const NAMESPACE = { id: "ns_docs", slug: "docs", organizationId: "org_acme" };

let reply: () => Response;

const rpcResponse = (status: number, json: unknown) =>
  new Response(JSON.stringify({ json, meta: [] }), {
    status,
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  vi.resetModules();
  reply = () => rpcResponse(200, NAMESPACE);
  vi.doMock("@/lib/utils", () => ({
    getBaseUrl: () => "http://localhost:3000",
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(reply())),
  );
});

afterEach(() => {
  vi.doUnmock("@/lib/utils");
  vi.unstubAllGlobals();
});

describe("namespace route loader", () => {
  const runLoader = async (queryClient: QueryClient) => {
    const { Route } =
      await import("@/routes/_dashboard/$slug/$namespaceSlug/route");
    const loader = Route.options.loader as unknown as (args: {
      context: { queryClient: QueryClient };
      params: { slug: string; namespaceSlug: string };
    }) => Promise<unknown>;
    return loader({
      context: { queryClient },
      params: { slug: "acme", namespaceSlug: "docs" },
    });
  };

  it("loads the namespace before the pages render", async () => {
    const { orpc } = await import("@/lib/orpc");
    const queryClient = new QueryClient();

    await runLoader(queryClient);

    expect(
      queryClient.getQueryData(
        orpc.internal.namespaces.getBySlug.queryKey({
          input: { orgSlug: "acme", slug: "docs" },
        }),
      ),
    ).toEqual(NAMESPACE);
  });

  it("is the whole-page 404 when the namespace can't be loaded", async () => {
    reply = () =>
      rpcResponse(404, {
        defined: false,
        code: "not_found",
        status: 404,
        message: "Namespace not found",
      });

    const thrown: unknown = await runLoader(new QueryClient()).catch(
      (error: unknown) => error,
    );

    expect(isNotFound(thrown)).toBe(true);
    expect(thrown).toMatchObject({ routeId: rootRouteId });
  });
});
