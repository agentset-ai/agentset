/**
 * P8 `search.execute` on both transports, engine faked: session callers
 * (RPC) query with strong consistency, API keys (REST) with the store's
 * default; both add one search to the organization's usage; the engine
 * results come back unvalidated (B-12).
 */
import type { RouterClient } from "@orpc/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { importForRegion } from "@agentset/test-utils/region";

import * as fake from "../orpc/fake";

/** `score` outside NodeSchema's 0..1: validating the output would reject it (B-12). */
const RESULTS = [{ id: "chunk-1", text: "hello", score: -0.5, rerankScore: 7 }];

const engine = {
  getNamespaceEmbeddingModel: vi.fn(() => Promise.resolve("embedding-model")),
  getNamespaceVectorStore: vi.fn(() => Promise.resolve("vector-store")),
  queryVectorStore: vi.fn(() =>
    Promise.resolve({ query: "q", unorderedIds: null, results: RESULTS }),
  ),
};
const usage = { incrementOrganizationSearchUsage: vi.fn() };

const MOCKED = [
  "../../src/api-key",
  "../../src/rate-limit",
  "../../src/services/namespaces/cache",
  "../../src/services/organizations/membership",
  "../../src/analytics",
  "../../src/usage",
  "@agentset/engine",
] as const;

const loadModules = async () => {
  vi.doMock("../../src/api-key", () => ({
    getApiKeyInfo: fake.getApiKeyInfo,
  }));
  vi.doMock("../../src/rate-limit", () => ({ ratelimit: fake.ratelimit }));
  vi.doMock("../../src/services/namespaces/cache", () => ({
    getCachedNamespace: fake.getCachedNamespace,
  }));
  vi.doMock("../../src/services/organizations/membership", () => ({
    getMembership: fake.getMembership,
    getNamespaceForMember: fake.getNamespaceForMember,
  }));
  vi.doMock("../../src/analytics", () => fake.analytics);
  vi.doMock("../../src/usage", () => usage);
  vi.doMock("@agentset/engine", () => engine);

  const [
    { search },
    { createRestHandler },
    { createRpcHandler },
    { createORPCClient },
    { RPCLink },
  ] = await Promise.all([
    import("../../src/router/public/search"),
    import("../../src/orpc/handlers/rest"),
    import("../../src/orpc/handlers/rpc"),
    import("@orpc/client"),
    import("@orpc/client/fetch"),
  ]);

  const router = { public: { search } };
  const handleRpc = createRpcHandler(router, {
    isAppHost: fake.isAppHost,
    appBaseUrl: fake.appBaseUrl,
  });
  const rpcClient = (headers: Record<string, string>) =>
    createORPCClient<RouterClient<typeof router>>(
      new RPCLink({
        url: "http://localhost:3000/api/rpc",
        headers: { ...fake.SAME_ORIGIN, ...headers },
        fetch: (request) =>
          handleRpc(request, {
            getSession: () => fake.sessionFromHeaders(request.headers),
          }),
      }),
    );
  return { handleRest: createRestHandler(router), rpcClient };
};

type Loaded = Awaited<ReturnType<typeof loadModules>>;

const queryOptions = () =>
  (engine.queryVectorStore.mock.calls.at(-1) as unknown[] | undefined)?.[0];

describe("search.execute", () => {
  let app: Loaded;

  beforeAll(async () => {
    app = await importForRegion("us", loadModules, {
      env: { SKIP_ENV_VALIDATION: "1" },
    });
  });
  afterAll(() => {
    for (const path of MOCKED) vi.doUnmock(path);
  });
  beforeEach(() => {
    fake.resetState();
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  it("session callers search with strong consistency", async () => {
    const results = await app
      .rpcClient(fake.sessionCookie("member"))
      .public.search.execute({ namespaceId: "ns_nsA", query: "hello" });

    expect(results).toEqual(RESULTS);
    expect(queryOptions()).toMatchObject({
      query: "hello",
      consistency: "strong",
    });
    expect(engine.getNamespaceVectorStore).toHaveBeenCalledWith(
      expect.objectContaining({ id: "nsA" }),
      undefined,
    );
    expect(
      usage.incrementOrganizationSearchUsage,
    ).toHaveBeenCalledExactlyOnceWith("cpro1");
  });

  it("API keys keep the store's default consistency; results unvalidated", async () => {
    const response = await app.handleRest(
      new Request("http://api.localhost:3000/v1/namespace/ns_nsA/search", {
        method: "POST",
        headers: {
          authorization: "Bearer agentset_prokey",
          "content-type": "application/json",
          "x-tenant-id": "t1",
        },
        body: JSON.stringify({ query: "hello", rerank: false }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: RESULTS });
    expect(queryOptions()).toHaveProperty("consistency", undefined);
    expect(queryOptions()).toMatchObject({ rerank: false });
    expect(engine.getNamespaceVectorStore).toHaveBeenCalledWith(
      expect.objectContaining({ id: "nsA" }),
      "t1",
    );
    expect(
      usage.incrementOrganizationSearchUsage,
    ).toHaveBeenCalledExactlyOnceWith("cpro1");
  });

  it("refuses keyword search on Pinecone before querying", async () => {
    fake.state.namespaces[0]!.vectorStoreConfig = {
      provider: "PINECONE",
      apiKey: fake.PROVIDER_KEY,
      indexHost: "https://index.example.test",
    };

    await expect(
      app.rpcClient(fake.sessionCookie("member")).public.search.execute({
        namespaceId: "ns_nsA",
        query: "hello",
        mode: "keyword",
      }),
    ).rejects.toMatchObject({
      code: "bad_request",
      status: 400,
      message: "Keyword search is not enabled for this namespace",
    });
    expect(engine.queryVectorStore).not.toHaveBeenCalled();
    expect(usage.incrementOrganizationSearchUsage).not.toHaveBeenCalled();
  });
});
