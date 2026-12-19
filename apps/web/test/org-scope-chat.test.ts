import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

const SCHEMA_PATH = "@/app/api/(internal-api)/chat/schema";

const MOCKED_MODULES = [
  "@/env.client",
  "@/env.server",
  "@agentset/api/env",
  "@/lib/api/session",
  "@agentset/api/rate-limit",
  "@agentset/api/tenant",
  "@agentset/api/api-key",
  "@agentset/api/analytics",
  "@/lib/agentic-search",
  "@/lib/agentic-search/tools",
  "@agentset/db/client",
  "@agentset/engine",
  "@vercel/functions",
  "ai",
  SCHEMA_PATH,
];

const loadRoute = async (status: string) => {
  vi.resetModules();

  const namespace = { id: "ns_1", organizationId: "org_1", status };
  const authenticateRequestSession = vi.fn(() =>
    Promise.resolve({ namespace, session: { user: { id: "user_1" } } }),
  );
  const agenticSearchPipeline = vi.fn(() =>
    Promise.resolve(new Response("stream")),
  );
  const parseAsync = vi.fn(() =>
    Promise.resolve({
      messages: [{ role: "user" }],
      llmModel: "openai:gpt-5.1",
      topK: 50,
      rerankLimit: 15,
      rerankModel: "cohere:rerank-v3.5",
      mode: "fast",
      temperature: 0,
    }),
  );

  const envModule = () => ({ env: { NODE_ENV: "development" } });
  mockWebEnv(envModule);
  vi.doMock("@agentset/api/env", envModule);
  vi.doMock("@/lib/api/session", () => ({ authenticateRequestSession }));
  vi.doMock("@agentset/api/rate-limit", () => ({
    ratelimit: () => ({
      limit: () =>
        Promise.resolve({ success: true, limit: 600, reset: 0, remaining: 1 }),
    }),
  }));
  vi.doMock("@agentset/api/tenant", () => ({
    getTenantFromRequest: () => undefined,
  }));
  vi.doMock("@agentset/api/api-key", () => ({ getApiKeyInfo: vi.fn() }));
  vi.doMock("@agentset/api/analytics", () => ({
    flushServerEvents: vi.fn(),
    identifyOrganization: vi.fn(),
    logServerEvent: vi.fn(),
  }));
  vi.doMock("@/lib/agentic-search", () => ({ agenticSearchPipeline }));
  vi.doMock("@/lib/agentic-search/tools", () => ({ agenticTools: {} }));
  vi.doMock("@agentset/db/client", () => ({ db: {} }));
  vi.doMock("@agentset/engine", () => ({
    getNamespaceEmbeddingModel: vi.fn(() => Promise.resolve({})),
    getNamespaceLanguageModel: vi.fn(() => ({})),
    getNamespaceVectorStore: vi.fn(() => Promise.resolve({})),
  }));
  vi.doMock("@vercel/functions", () => ({ waitUntil: vi.fn() }));
  vi.doMock("ai", () => ({
    convertToModelMessages: vi.fn(() => [{ role: "user", content: "hi" }]),
    pruneMessages: vi.fn(({ messages }: { messages: unknown }) => messages),
  }));
  vi.doMock(SCHEMA_PATH, () => ({ chatSchema: { parseAsync } }));

  const { POST } = await import("@/app/api/(internal-api)/chat/route");
  return { POST, agenticSearchPipeline, parseAsync };
};

const request = () =>
  new NextRequest("https://app.test/api/chat?namespaceId=ns_1", {
    method: "POST",
    body: JSON.stringify({ messages: [] }),
    headers: { "content-type": "application/json" },
  });

afterEach(() => {
  vi.restoreAllMocks();
  for (const path of MOCKED_MODULES) vi.doUnmock(path);
});

describe("/api/chat namespace status", () => {
  it("chats with active namespaces", async () => {
    const { POST, agenticSearchPipeline } = await loadRoute("ACTIVE");

    const res = await POST(request(), { params: Promise.resolve({}) });

    expect(res.status).toBe(200);
    expect(agenticSearchPipeline).toHaveBeenCalledTimes(1);
  });

  it("answers not found for namespaces being deleted", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { POST, agenticSearchPipeline, parseAsync } =
      await loadRoute("DELETING");

    const res = await POST(request(), { params: Promise.resolve({}) });

    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: "not_found", message: "Namespace not found" },
    });
    expect(parseAsync).not.toHaveBeenCalled();
    expect(agenticSearchPipeline).not.toHaveBeenCalled();
  });
});
