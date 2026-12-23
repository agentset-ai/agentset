import { afterEach, describe, expect, it, vi } from "vitest";

const MOCKED = [
  "@agentset/api/log",
  "@agentset/api/rate-limit",
  "@/lib/api/hosting-auth",
  "@agentset/api/usage",
  "@agentset/api/hosting/visitor",
  "@/lib/agentic-search",
  "@/lib/agentic-search/tools",
  "@agentset/engine",
  "ai",
  "@/lib/api/routes/hosting-chat-schema",
];

const hostingRow = (organization = { searchUsage: 0, searchLimit: 1000 }) => ({
  id: "hosting_1",
  systemPrompt: null,
  searchEnabled: true,
  rerankConfig: null,
  llmConfig: null,
  topK: 10,
  protected: false,
  allowedEmails: [],
  allowedEmailDomains: [],
  domain: null,
  namespace: {
    id: "ns_1",
    vectorStoreConfig: null,
    embeddingConfig: null,
    organization: { plan: "free", ...organization },
  },
});

const loadRoute = async (
  hosting: ReturnType<typeof hostingRow> | null = hostingRow(),
) => {
  vi.resetModules();
  // rejected requests are logged by the error handler
  vi.spyOn(console, "error").mockImplementation(() => undefined);

  const findHostingForVisitor = vi.fn((_namespaceId: string) =>
    Promise.resolve(hosting),
  );
  const incrementSearchUsage = vi.fn();
  const agenticSearchPipeline = vi.fn(
    (_options: { afterRun: (totalQueries: number) => void }) =>
      Promise.resolve(new Response("stream")),
  );

  vi.doMock("@agentset/api/log", () => ({ logRequestError: vi.fn() }));
  vi.doMock("@agentset/api/rate-limit", () => ({
    ratelimit: () => ({ limit: () => Promise.resolve({ success: true }) }),
  }));
  vi.doMock("@/lib/api/hosting-auth", () => ({
    hostingAuth: vi.fn(() => Promise.resolve(true)),
  }));
  vi.doMock("@agentset/api/usage", () => ({ incrementSearchUsage }));
  vi.doMock("@agentset/api/hosting/visitor", () => ({
    findHostingForVisitor,
  }));
  vi.doMock("@/lib/agentic-search", () => ({ agenticSearchPipeline }));
  vi.doMock("@/lib/agentic-search/tools", () => ({ agenticTools: {} }));
  vi.doMock("@agentset/engine", () => ({
    getNamespaceLanguageModel: vi.fn(() => ({})),
    getNamespaceVectorStore: vi.fn(() => Promise.resolve({})),
    getNamespaceEmbeddingModel: vi.fn(() => Promise.resolve({})),
  }));
  vi.doMock("ai", () => ({
    convertToModelMessages: vi.fn(() => [{ role: "user", content: "hi" }]),
    pruneMessages: vi.fn(({ messages }: { messages: unknown }) => messages),
  }));
  vi.doMock("@/lib/api/routes/hosting-chat-schema", () => ({
    hostingChatSchema: {
      parseAsync: () => Promise.resolve({ messages: [{ role: "user" }] }),
    },
  }));

  const { createHostingChatRoute } =
    await import("@/lib/api/routes/hosting-chat");
  const POST = createHostingChatRoute({ getSessionForHost: vi.fn() });

  const chat = () =>
    POST(
      new Request(
        "https://docs.example.com/api/hosting-chat?namespaceId=ns_1",
        {
          method: "POST",
          body: JSON.stringify({ messages: [] }),
          headers: { "content-type": "application/json" },
        },
      ),
    );

  return {
    chat,
    findHostingForVisitor,
    incrementSearchUsage,
    agenticSearchPipeline,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const path of MOCKED) vi.doUnmock(path);
});

describe("hosting chat route", () => {
  it("chats with the namespace's hosting and counts the searches", async () => {
    const {
      chat,
      findHostingForVisitor,
      incrementSearchUsage,
      agenticSearchPipeline,
    } = await loadRoute();

    const res = await chat();

    expect(res.status).toBe(200);
    expect(findHostingForVisitor).toHaveBeenCalledExactlyOnceWith("ns_1");
    expect(incrementSearchUsage).not.toHaveBeenCalled();

    const { afterRun } = agenticSearchPipeline.mock.calls[0]![0];
    afterRun(2);
    // a run without searches still counts as one
    afterRun(0);
    expect(incrementSearchUsage.mock.calls).toEqual([
      ["ns_1", 2],
      ["ns_1", 1],
    ]);
  });

  it("answers not found for a namespace without a hosting", async () => {
    const { chat, agenticSearchPipeline } = await loadRoute(null);

    const res = await chat();

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: "not_found", message: "Hosting not found" },
    });
    expect(agenticSearchPipeline).not.toHaveBeenCalled();
  });

  it("stops chatting once the retrieval quota is used up", async () => {
    const { chat, agenticSearchPipeline } = await loadRoute(
      hostingRow({ searchUsage: 1000, searchLimit: 1000 }),
    );

    const res = await chat();

    expect(res.status).toBe(429);
    expect(agenticSearchPipeline).not.toHaveBeenCalled();
  });
});
