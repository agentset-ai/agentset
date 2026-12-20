/**
 * The agentic chat pipeline behind /api/chat and /api/hosting-chat, run
 * against a mock model: the AI SDK UI message stream it answers with (SSE,
 * protocol v1, the events useChat parses), the search tool's context and
 * outputs, usage metering and error redaction.
 */
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type * as Ai from "ai";
import type { ModelMessage } from "ai";
import { MockEmbeddingModelV4, MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";

const SYSTEM_PROMPT = "You answer from the knowledge base.";

const RESULT = {
  id: "doc_1#chunk_1",
  text: "Chunk text.",
  score: 0.9,
  rerankScore: 0.8,
  metadata: {
    documentId: "doc_1",
    sequence_number: 3,
    filename: "guide.pdf",
    namespaceId: "ns_1",
    topic: "billing",
  },
};

const USAGE = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

const toolStep = (): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  {
    type: "tool-call",
    toolCallId: "call_1",
    toolName: "search",
    input: JSON.stringify({
      query: "refunds",
      mode: "semantic",
      label: "Looking up refunds",
    }),
  },
  {
    type: "finish",
    finishReason: { unified: "tool-calls", raw: "tool_calls" },
    usage: USAGE,
  },
];

const textStep = (text: string): LanguageModelV4StreamPart[] => [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "text_1" },
  { type: "text-delta", id: "text_1", delta: text },
  { type: "text-end", id: "text_1" },
  {
    type: "finish",
    finishReason: { unified: "stop", raw: "stop" },
    usage: USAGE,
  },
];

const streamOf = (parts: LanguageModelV4StreamPart[]) => ({
  stream: new ReadableStream<LanguageModelV4StreamPart>({
    start(controller) {
      for (const part of parts) controller.enqueue(part);
      controller.close();
    },
  }),
});

const loadPipeline = async ({
  queryVectorStore = vi.fn(() =>
    Promise.resolve({ query: "refunds", results: [RESULT] }),
  ),
}: { queryVectorStore?: ReturnType<typeof vi.fn> } = {}) => {
  vi.resetModules();
  const logRequestError = vi.fn();
  vi.doMock("@agentset/api/log", () => ({ logRequestError }));
  vi.doMock("@agentset/api/agentic-search/prompts", () => ({
    resolveSystemPrompt: (prompt?: string | null) => prompt ?? "default",
  }));
  vi.doMock("@agentset/engine", () => ({
    queryVectorStore,
    expandChunk: vi.fn(() => Promise.resolve([])),
  }));
  const { agenticSearchPipeline } = await import("@/lib/agentic-search");
  return { agenticSearchPipeline, logRequestError, queryVectorStore };
};

const vectorStore = {
  supportsKeyword: () => true,
  supportsOrderedQuery: () => false,
};

const messages: ModelMessage[] = [{ role: "user", content: "Refund policy?" }];

/** The SSE events of a UI message stream response, `[DONE]` included. */
const readEvents = async (response: Response) => {
  const body = await response.text();
  return [...body.matchAll(/^data: (.*)$/gm)].map((match) =>
    match[1] === "[DONE]"
      ? "[DONE]"
      : (JSON.parse(match[1]!) as { type: string } & Record<string, unknown>),
  );
};

const types = (events: Awaited<ReturnType<typeof readEvents>>) =>
  events.map((event) => (event === "[DONE]" ? event : event.type));

afterEach(() => {
  vi.doUnmock("ai");
  vi.doUnmock("@agentset/api/log");
  vi.doUnmock("@agentset/api/agentic-search/prompts");
  vi.doUnmock("@agentset/engine");
});

describe("agenticSearchPipeline", () => {
  it("streams a search step, then the answer, as a UI message stream", async () => {
    const { agenticSearchPipeline, queryVectorStore } = await loadPipeline();
    const embeddingModel = new MockEmbeddingModelV4();
    const model = new MockLanguageModelV4({
      doStream: [
        streamOf(toolStep()),
        streamOf(textStep("Refunds take 5 days.")),
      ],
    });
    const afterRun = vi.fn();

    const response = agenticSearchPipeline({
      languageModel: { model },
      systemPrompt: SYSTEM_PROMPT,
      messages,
      temperature: 0,
      context: {
        vectorStore: vectorStore as never,
        embeddingModel,
        search: { topK: 30, keywordTopK: 10, rerank: { limit: 10 } },
      },
      afterRun,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");

    const events = await readEvents(response);
    expect(types(events)).toEqual([
      "start",
      "start-step",
      // the mock model sends the whole tool call at once (no input deltas)
      "tool-input-available",
      "tool-output-available",
      "finish-step",
      "start-step",
      "text-start",
      // smoothStream: one delta per word
      "text-delta",
      "text-delta",
      "text-delta",
      "text-delta",
      "text-end",
      "finish-step",
      "finish",
      "[DONE]",
    ]);

    const text = events
      .flatMap((event) =>
        event !== "[DONE]" && event.type === "text-delta" ? [event.delta] : [],
      )
      .join("");
    expect(text).toBe("Refunds take 5 days.");

    // the UI gets the whole chunk (citations, the logs dialog) ...
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "tool-input-available",
        toolCallId: "call_1",
        toolName: "search",
        input: {
          query: "refunds",
          mode: "semantic",
          label: "Looking up refunds",
        },
      }),
    );
    expect(events).toContainEqual({
      type: "tool-output-available",
      toolCallId: "call_1",
      output: [
        {
          id: "doc_1#chunk_1",
          documentId: "doc_1",
          sequence_number: 3,
          filename: "guide.pdf",
          text: "Chunk text.",
          metadata: { topic: "billing" },
          score: 0.9,
          rerankScore: 0.8,
        },
      ],
    });

    // ... the search ran with the route's retrieval config, never the model's
    expect(queryVectorStore).toHaveBeenCalledOnce();
    expect(queryVectorStore).toHaveBeenCalledWith({
      query: "refunds",
      mode: "semantic",
      vectorStore,
      embeddingModel,
      topK: 30,
      rerank: { limit: 10 },
      includeMetadata: true,
    });

    // first step: the instructions and the conversation; only `search`
    // when the store can't fetch ordered ranges
    const [first, second] = model.doStreamCalls;
    expect(first!.prompt[0]).toEqual({
      role: "system",
      content: SYSTEM_PROMPT,
    });
    expect(first!.tools?.map((tool) => tool.name)).toEqual(["search"]);
    expect(first!.maxOutputTokens).toBe(5000);

    // ... the model reads the chunk without the ranking scores
    expect(second!.prompt.at(-1)).toMatchObject({
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "call_1",
          toolName: "search",
          output: {
            type: "json",
            value: [
              {
                id: "doc_1#chunk_1",
                documentId: "doc_1",
                sequence_number: 3,
                filename: "guide.pdf",
                text: "Chunk text.",
                metadata: { topic: "billing" },
              },
            ],
          },
        },
      ],
    });

    // metered once, with the number of vector store queries
    expect(afterRun).toHaveBeenCalledOnce();
    expect(afterRun).toHaveBeenCalledWith(1);
  });

  it("offers expand when the store fetches ordered ranges", async () => {
    const { agenticSearchPipeline } = await loadPipeline();
    const model = new MockLanguageModelV4({
      doStream: streamOf(textStep("Hi.")),
    });

    const response = agenticSearchPipeline({
      languageModel: { model },
      messages,
      context: {
        vectorStore: {
          ...vectorStore,
          supportsOrderedQuery: () => true,
        } as never,
        embeddingModel: new MockEmbeddingModelV4(),
        search: { topK: 10, keywordTopK: 10, rerank: false },
      },
    });
    await response.text();

    expect(model.doStreamCalls[0]!.tools?.map((tool) => tool.name)).toEqual([
      "search",
      "expand",
    ]);
  });

  it("sends a generic error, never the provider's message", async () => {
    const { agenticSearchPipeline, logRequestError } = await loadPipeline();
    const model = new MockLanguageModelV4({
      doStream: () => Promise.reject(new Error("upstream detail")),
    });
    const afterRun = vi.fn();

    const response = agenticSearchPipeline({
      languageModel: { model },
      messages,
      context: {
        vectorStore: vectorStore as never,
        embeddingModel: new MockEmbeddingModelV4(),
        search: { topK: 10, keywordTopK: 10, rerank: false },
      },
      afterRun,
    });
    const body = await response.text();

    expect(body).not.toContain("upstream detail");
    expect(await readEvents(new Response(body))).toContainEqual({
      type: "error",
      errorText: "An error occurred",
    });
    expect(logRequestError).toHaveBeenCalled();
  });

  it("redacts a failed search for the client", async () => {
    const { agenticSearchPipeline, logRequestError } = await loadPipeline({
      queryVectorStore: vi.fn(() => Promise.reject(new Error("store detail"))),
    });
    const model = new MockLanguageModelV4({
      doStream: [streamOf(toolStep()), streamOf(textStep("Sorry."))],
    });

    const response = agenticSearchPipeline({
      languageModel: { model },
      messages,
      context: {
        vectorStore: vectorStore as never,
        embeddingModel: new MockEmbeddingModelV4(),
        search: { topK: 10, keywordTopK: 10, rerank: false },
      },
    });
    const events = await readEvents(response);

    expect(events).toContainEqual({
      type: "tool-output-error",
      toolCallId: "call_1",
      errorText: "An error occurred",
    });
    expect(JSON.stringify(events)).not.toContain("store detail");
    expect(logRequestError).toHaveBeenCalled();
    expect(types(events).at(-2)).toBe("finish");
  });

  it("meters an aborted run once", async () => {
    const { agenticSearchPipeline } = await loadPipeline();
    const controller = new AbortController();
    const model = new MockLanguageModelV4({
      doStream: ({ abortSignal }) =>
        Promise.resolve({
          stream: new ReadableStream<LanguageModelV4StreamPart>({
            start(stream) {
              stream.enqueue({ type: "stream-start", warnings: [] });
              stream.enqueue({ type: "text-start", id: "text_1" });
              stream.enqueue({
                type: "text-delta",
                id: "text_1",
                delta: "Hal",
              });
              abortSignal?.addEventListener("abort", () =>
                stream.error(abortSignal.reason),
              );
            },
          }),
        }),
    });
    const afterRun = vi.fn();

    const response = agenticSearchPipeline({
      languageModel: { model },
      messages,
      context: {
        vectorStore: vectorStore as never,
        embeddingModel: new MockEmbeddingModelV4(),
        search: { topK: 10, keywordTopK: 10, rerank: false },
      },
      abortSignal: controller.signal,
      afterRun,
    });
    const reader = response.body!.getReader();
    await reader.read();
    controller.abort();
    while (!(await reader.read()).done) {
      // drain
    }

    expect(afterRun).toHaveBeenCalledOnce();
    expect(afterRun).toHaveBeenCalledWith(0);
  });

  it("meters once when a run reports both its abort and its end", async () => {
    // AI SDK 7 calls one of the two; a release that calls both must not
    // meter the run twice
    vi.doMock("ai", async (importOriginal) => {
      const ai = await importOriginal<typeof Ai>();
      const streamText: typeof ai.streamText = (options) => {
        void options.onAbort?.({ steps: [] } as never);
        void options.onEnd?.({} as never);
        return {
          stream: new ReadableStream({ start: (c) => c.close() }),
        } as never;
      };
      return { ...ai, streamText };
    });
    const { agenticSearchPipeline } = await loadPipeline();
    const afterRun = vi.fn();

    const response = agenticSearchPipeline({
      languageModel: { model: new MockLanguageModelV4() },
      messages,
      context: {
        vectorStore: vectorStore as never,
        embeddingModel: new MockEmbeddingModelV4(),
        search: { topK: 10, keywordTopK: 10, rerank: false },
      },
      afterRun,
    });
    await response.text();

    expect(afterRun).toHaveBeenCalledOnce();
  });
});
