import { afterEach, describe, expect, it, vi } from "vitest";

import { INFINITY_NUMBER } from "@agentset/utils";

const VISITOR_IP = "203.0.113.7";

const hostingRow = (overrides: {
  searchEnabled?: boolean;
  organization?: { searchUsage: number; searchLimit: number };
}) => ({
  id: "hosting_1",
  protected: false,
  allowedEmails: [],
  allowedEmailDomains: [],
  searchEnabled: overrides.searchEnabled ?? true,
  rerankConfig: null,
  llmConfig: null,
  topK: 10,
  namespace: {
    id: "ns_1",
    vectorStoreConfig: null,
    embeddingConfig: null,
    organization: {
      plan: "free",
      ...(overrides.organization ?? { searchUsage: 0, searchLimit: 1000 }),
    },
  },
});

const loadRoute = async ({
  hosting = hostingRow({}),
  allowed = true,
}: {
  hosting?: ReturnType<typeof hostingRow>;
  allowed?: boolean;
} = {}) => {
  vi.resetModules();
  // rejected requests are logged by the error handler
  vi.spyOn(console, "error").mockImplementation(() => undefined);

  const limit = vi.fn((_key: string) => Promise.resolve({ success: allowed }));
  const ratelimit = vi.fn(() => ({ limit }));
  const agenticSearch = vi.fn(() =>
    Promise.resolve({
      totalQueries: 2,
      queries: [{ type: "semantic", query: "setup" }],
      chunks: { chunk_1: { id: "chunk_1", text: "Setup", score: 0.9 } },
    }),
  );
  const incrementSearchUsage = vi.fn();

  vi.doMock("@agentset/api/log", () => ({ logRequestError: vi.fn() }));
  vi.doMock("@agentset/api/rate-limit", () => ({ ratelimit }));
  vi.doMock("@/lib/api/hosting-auth", () => ({
    hostingAuth: vi.fn(() => Promise.resolve(true)),
  }));
  vi.doMock("@agentset/api/usage", () => ({ incrementSearchUsage }));
  vi.doMock("@/lib/agentic/search", () => ({ agenticSearch }));
  const findHostingForVisitor = vi.fn((_namespaceId: string) =>
    Promise.resolve(hosting),
  );
  vi.doMock("@agentset/api/hosting/visitor", () => ({
    findHostingForVisitor,
  }));
  vi.doMock("@agentset/engine", () => ({
    getNamespaceLanguageModel: vi.fn(() => ({})),
    getNamespaceVectorStore: vi.fn(() => Promise.resolve({})),
    getNamespaceEmbeddingModel: vi.fn(() => Promise.resolve({})),
  }));

  // the handler Next and Start both serve
  const { createHostingSearchRoute } =
    await import("@/lib/api/routes/hosting-search");
  const POST = createHostingSearchRoute({ getSessionForHost: vi.fn() });

  const search = async () => {
    const res = await POST(
      new Request(
        "https://docs.example.com/api/hosting-search?namespaceId=ns_1",
        {
          method: "POST",
          body: JSON.stringify({ query: "setup" }),
          headers: { "x-forwarded-for": `${VISITOR_IP}, 10.0.0.1` },
        },
      ),
    );
    return {
      status: res.status,
      body: (await res.json()) as {
        success: boolean;
        data?: unknown;
        error?: { code: string; message: string };
      },
    };
  };

  return {
    search,
    limit,
    ratelimit,
    agenticSearch,
    incrementSearchUsage,
    findHostingForVisitor,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const path of [
    "@agentset/api/log",
    "@agentset/api/rate-limit",
    "@/lib/api/hosting-auth",
    "@agentset/api/usage",
    "@/lib/agentic/search",
    "@agentset/api/hosting/visitor",
    "@agentset/engine",
  ]) {
    vi.doUnmock(path);
  }
});

describe("hosting search route", () => {
  it("searches and counts usage within the limits", async () => {
    const {
      search,
      limit,
      agenticSearch,
      incrementSearchUsage,
      findHostingForVisitor,
    } = await loadRoute();

    const { status, body } = await search();

    expect(status).toBe(200);
    expect(findHostingForVisitor).toHaveBeenCalledExactlyOnceWith("ns_1");
    expect(body).toMatchObject({
      success: true,
      data: { totalQueries: 2, chunks: [{ id: "chunk_1" }] },
    });
    expect(limit).toHaveBeenCalledWith(
      `hosting-search:hosting_1:${VISITOR_IP}`,
    );
    expect(agenticSearch).toHaveBeenCalledTimes(1);
    expect(incrementSearchUsage).toHaveBeenCalledWith("ns_1", 2);
  });

  it("limits each visitor to 30 searches a minute", async () => {
    const { search, ratelimit, agenticSearch, incrementSearchUsage } =
      await loadRoute({ allowed: false });

    const { status, body } = await search();

    expect(ratelimit).toHaveBeenCalledWith(30, "1 m");
    expect(status).toBe(429);
    expect(body.error).toMatchObject({
      code: "rate_limit_exceeded",
      message: "Too many requests.",
    });
    expect(agenticSearch).not.toHaveBeenCalled();
    expect(incrementSearchUsage).not.toHaveBeenCalled();
  });

  it("stops searching once the retrieval quota is used up", async () => {
    const { search, agenticSearch } = await loadRoute({
      hosting: hostingRow({
        organization: { searchUsage: 1000, searchLimit: 1000 },
      }),
    });

    const { status, body } = await search();

    expect(status).toBe(429);
    expect(body.error).toMatchObject({
      code: "rate_limit_exceeded",
      message: expect.stringContaining("limit of 1000 retrievals") as string,
    });
    expect(agenticSearch).not.toHaveBeenCalled();
  });

  it("keeps searching on unlimited plans", async () => {
    const { search, agenticSearch } = await loadRoute({
      hosting: hostingRow({
        organization: { searchUsage: 5000, searchLimit: INFINITY_NUMBER },
      }),
    });

    const { status } = await search();

    expect(status).toBe(200);
    expect(agenticSearch).toHaveBeenCalledTimes(1);
  });

  it("returns disabled search before counting the visitor", async () => {
    const { search, limit, agenticSearch } = await loadRoute({
      hosting: hostingRow({ searchEnabled: false }),
    });

    const { status } = await search();

    expect(status).toBe(403);
    expect(limit).not.toHaveBeenCalled();
    expect(agenticSearch).not.toHaveBeenCalled();
  });
});

describe("hosting visitor limits", () => {
  const loadLimits = async (allowed = true) => {
    vi.resetModules();
    const limit = vi.fn((_key: string) =>
      Promise.resolve({ success: allowed }),
    );
    vi.doMock("@agentset/api/rate-limit", () => ({
      ratelimit: () => ({ limit }),
    }));

    return { limits: await import("@agentset/api/hosting/limits"), limit };
  };

  it.each([
    [{ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }, "198.51.100.1"],
    [{}, "unknown"],
  ])("keys visitors by their first forwarded ip", async (headers, ip) => {
    const { limits, limit } = await loadLimits();

    await limits.limitHostingVisitor(
      new Request("https://docs.example.com", { headers }),
      "hosting-chat",
      "hosting_1",
    );

    expect(limit).toHaveBeenCalledWith(`hosting-chat:hosting_1:${ip}`);
  });

  it("allows usage below the quota", async () => {
    const { limits } = await loadLimits();

    expect(() =>
      limits.checkHostingSearchQuota({
        plan: "pro",
        searchUsage: 9,
        searchLimit: 10,
      }),
    ).not.toThrow();
  });
});
