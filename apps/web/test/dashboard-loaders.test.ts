/**
 * The dashboard route loaders' query helpers (src/features/<feature>/hooks.ts,
 * Start's `_dashboard/$slug/**` routes): they fill the query cache under the
 * keys the pages' hooks read, start a page's queries only where the page
 * runs them, and never throw (the page shows a failed call itself), except
 * the namespace pages' loader: a namespace it can't load is the whole-page
 * 404.
 */
import { QueryClient } from "@tanstack/react-query";
import { isNotFound, rootRouteId } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const requests: Request[] = [];
let reply: (path: string) => Response;

const rpcResponse = (status: number, json: unknown) =>
  new Response(JSON.stringify({ json, meta: [] }), {
    status,
    headers: { "content-type": "application/json" },
  });

const NOT_FOUND = {
  defined: false,
  code: "not_found",
  status: 404,
  message: "Organization not found",
};

const ORGANIZATION = {
  id: "org_acme",
  slug: "acme",
  stripeId: "cus_acme",
  isAdmin: true,
};

const NAMESPACE = { id: "ns_docs", slug: "docs", organizationId: "org_acme" };

const load = async () => {
  const [
    organizations,
    namespaces,
    billing,
    webhooks,
    apiKeys,
    { orpc },
    orpcQuery,
  ] = await Promise.all([
    import("@/features/organizations/hooks"),
    import("@/features/namespaces/hooks"),
    import("@/features/billing/hooks"),
    import("@/features/webhooks/hooks"),
    import("@/features/api-keys/hooks"),
    import("@/lib/orpc"),
    import("@/lib/orpc-query"),
  ]);
  return {
    organizations,
    namespaces,
    billing,
    webhooks,
    apiKeys,
    orpc,
    ...orpcQuery,
  };
};

const paths = () => requests.map((request) => new URL(request.url).pathname);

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
      const request = new Request(input, init);
      requests.push(request);
      return Promise.resolve(reply(new URL(request.url).pathname));
    }),
  );
});

afterEach(() => {
  vi.doUnmock("@/lib/utils");
  vi.unstubAllGlobals();
});

describe("ensureOrganization", () => {
  it("caches the organization under useOrganization()'s key, once", async () => {
    const { organizations, orpc } = await load();
    reply = () => rpcResponse(200, ORGANIZATION);
    const queryClient = new QueryClient();

    await expect(
      organizations.ensureOrganization(queryClient, "acme"),
    ).resolves.toEqual(ORGANIZATION);
    await organizations.ensureOrganization(queryClient, "acme");

    expect(paths()).toEqual(["/api/rpc/internal/organizations/getBySlug"]);
    expect(await requests[0]?.json()).toEqual({ json: { orgSlug: "acme" } });
    expect(
      queryClient.getQueryData(
        orpc.internal.organizations.getBySlug.queryKey({
          input: { orgSlug: "acme" },
        }),
      ),
    ).toEqual(ORGANIZATION);
  });

  it("resolves undefined when the user cannot open it", async () => {
    const { organizations } = await load();
    reply = () => rpcResponse(404, NOT_FOUND);

    await expect(
      organizations.ensureOrganization(new QueryClient(), "other"),
    ).resolves.toBeUndefined();
  });
});

describe("ensureNamespace", () => {
  it("caches the namespace under useNamespace()'s key, once", async () => {
    const { namespaces, orpc } = await load();
    reply = () => rpcResponse(200, NAMESPACE);
    const queryClient = new QueryClient();
    const input = { orgSlug: "acme", slug: "docs" };

    await expect(
      namespaces.ensureNamespace(queryClient, input),
    ).resolves.toEqual(NAMESPACE);
    await namespaces.ensureNamespace(queryClient, input);

    expect(paths()).toEqual(["/api/rpc/internal/namespaces/getBySlug"]);
    expect(await requests[0]?.json()).toEqual({ json: input });
    expect(
      queryClient.getQueryData(
        orpc.internal.namespaces.getBySlug.queryKey({ input }),
      ),
    ).toEqual(NAMESPACE);
  });

  it("rejects when the user cannot open it", async () => {
    const { namespaces } = await load();
    reply = () =>
      rpcResponse(404, { ...NOT_FOUND, message: "Namespace not found" });

    await expect(
      namespaces.ensureNamespace(new QueryClient(), {
        orgSlug: "acme",
        slug: "gone",
      }),
    ).rejects.toThrow();
  });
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
    const { orpc } = await load();
    reply = () => rpcResponse(200, NAMESPACE);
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
      rpcResponse(404, { ...NOT_FOUND, message: "Namespace not found" });

    const thrown: unknown = await runLoader(new QueryClient()).catch(
      (error: unknown) => error,
    );

    expect(isNotFound(thrown)).toBe(true);
    expect(thrown).toMatchObject({ routeId: rootRouteId });
  });
});

describe("page prefetches", () => {
  it("query the organization's procedure under the hooks' keys", async () => {
    const { organizations, webhooks, apiKeys, orpc, organizationQuery } =
      await load();
    const queryClient = new QueryClient();

    await organizations.prefetchOrganizationMembers(queryClient, "org_acme");
    await webhooks.prefetchWebhooks(queryClient, "org_acme");
    await apiKeys.prefetchApiKeys(queryClient, "org_acme");

    expect(paths()).toEqual([
      "/api/rpc/internal/organizations/members",
      "/api/rpc/internal/webhooks/list",
      "/api/rpc/internal/apiKeys/list",
    ]);
    for (const request of requests) {
      expect(request.headers.get("x-organization-id")).toBe("org_acme");
    }
    const keys = [
      organizationQuery(orpc.internal.organizations.members, "org_acme"),
      organizationQuery(orpc.internal.webhooks.list, "org_acme"),
      organizationQuery(orpc.internal.apiKeys.list, "org_acme"),
    ].map(({ queryKey }) => queryKey);
    for (const queryKey of keys) {
      expect(queryClient.getQueryState(queryKey)?.status).toBe("success");
    }
  });

  it("query a webhook and its events by id", async () => {
    const { webhooks, orpc, organizationInputQuery } = await load();
    reply = () => rpcResponse(200, {});
    const queryClient = new QueryClient();

    await webhooks.prefetchWebhook(queryClient, "org_acme", "wh_1");
    await webhooks.prefetchWebhookEvents(queryClient, "org_acme", "wh_1");

    expect(paths()).toEqual([
      "/api/rpc/internal/webhooks/get",
      "/api/rpc/internal/webhooks/events",
    ]);
    const { queryKey } = organizationInputQuery(
      orpc.internal.webhooks.get,
      "org_acme",
      { webhookId: "wh_1" },
    );
    expect(queryClient.getQueryState(queryKey)?.status).toBe("success");
  });

  it("leave Stripe alone for an organization without a customer", async () => {
    const { billing } = await load();
    const queryClient = new QueryClient();
    const free = { id: "org_free", stripeId: null };

    await billing.prefetchInvoices(queryClient, free);
    await billing.prefetchPaymentMethods(queryClient, free);
    expect(requests).toEqual([]);

    await billing.prefetchInvoices(queryClient, ORGANIZATION);
    await billing.prefetchPaymentMethods(queryClient, ORGANIZATION);
    expect(paths()).toEqual([
      "/api/rpc/internal/billing/invoices",
      "/api/rpc/internal/billing/paymentMethods",
    ]);
  });

  it("never throw: a failed call stays in the cache for the page", async () => {
    const { webhooks, orpc, organizationQuery } = await load();
    reply = () => rpcResponse(403, { ...NOT_FOUND, code: "forbidden" });
    const queryClient = new QueryClient();

    await expect(
      webhooks.prefetchWebhooks(queryClient, "org_acme"),
    ).resolves.toBeUndefined();
    const { queryKey } = organizationQuery(
      orpc.internal.webhooks.list,
      "org_acme",
    );
    expect(queryClient.getQueryState(queryKey)?.status).toBe("error");
  });
});
