/**
 * The agentic chat pipeline behind /api/chat and /api/hosting-chat, run
 * against a mock model: the AI SDK UI message stream it answers with (SSE,
 * protocol v1, the events useChat parses, AI SDK 5 clients included), the
 * search tool's context and outputs, usage metering and error redaction.
 */
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type * as Ai from "ai";
import type { ModelMessage, UIMessage } from "ai";
import { toAiSdk5Chunk } from "@/lib/agentic-search/ai-sdk-5-chunks";
import { DefaultChatTransport, readUIMessageStream } from "ai";
import { MockEmbeddingModelV4, MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";

import { aiSdk5ChunkSchema } from "./helpers/ai-sdk-5-chunk-schema";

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
    const decoder = new TextDecoder();
    let body = decoder.decode((await reader.read()).value);
    controller.abort();
    for (
      let read = await reader.read();
      !read.done;
      read = await reader.read()
    ) {
      body += decoder.decode(read.value);
    }

    expect(afterRun).toHaveBeenCalledOnce();
    expect(afterRun).toHaveBeenCalledWith(0);
    // without AI SDK 7's abort reason, which AI SDK 5 clients reject
    expect(await readEvents(new Response(body))).toContainEqual({
      type: "abort",
    });
  });

  it("streams chunks AI SDK 5 clients parse, with what AI SDK 7 clients use", async () => {
    const { agenticSearchPipeline } = await loadPipeline();
    // as the Azure Responses API reports them: item ids on every part
    const call = { azure: { itemId: "fc_1" } };
    const input = JSON.stringify({
      query: "refunds",
      mode: "semantic",
      label: "Looking up refunds",
    });
    const model = new MockLanguageModelV4({
      doStream: [
        streamOf([
          { type: "stream-start", warnings: [] },
          {
            type: "tool-input-start",
            id: "call_1",
            toolName: "search",
            providerMetadata: call,
          },
          { type: "tool-input-delta", id: "call_1", delta: input },
          { type: "tool-input-end", id: "call_1", providerMetadata: call },
          {
            type: "tool-call",
            toolCallId: "call_1",
            toolName: "search",
            input,
            providerMetadata: call,
          },
          {
            type: "finish",
            finishReason: { unified: "tool-calls", raw: "tool_calls" },
            usage: USAGE,
          },
        ]),
        streamOf([
          { type: "stream-start", warnings: [] },
          {
            type: "reasoning-start",
            id: "rs_1",
            providerMetadata: { azure: { itemId: "rs_1" } },
          },
          { type: "reasoning-delta", id: "rs_1", delta: "Checking." },
          { type: "reasoning-end", id: "rs_1" },
          {
            type: "text-start",
            id: "msg_1",
            providerMetadata: { azure: { itemId: "msg_1" } },
          },
          { type: "text-delta", id: "msg_1", delta: "Refunds take 5 days." },
          {
            type: "text-end",
            id: "msg_1",
            providerMetadata: { azure: { itemId: "msg_1" } },
          },
          {
            type: "finish",
            finishReason: { unified: "stop", raw: "stop" },
            usage: USAGE,
          },
        ]),
      ],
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
    const body = await response.text();

    // every chunk passes AI SDK 5.0.121's strict chunk schema
    const events = await readEvents(new Response(body));
    for (const event of events) {
      if (event === "[DONE]") continue;
      expect(aiSdk5ChunkSchema.safeParse(event).error).toBeUndefined();
    }
    expect(events).toContainEqual(
      expect.objectContaining({
        type: "tool-input-start",
        toolCallId: "call_1",
      }),
    );

    // AI SDK 7's useChat builds the same message, the tool call's provider
    // metadata included (a continuation replays it)
    const transport = new DefaultChatTransport<UIMessage>({
      api: "/api/chat",
      fetch: () => Promise.resolve(new Response(body, response)),
    });
    let message: UIMessage | undefined;
    for await (const update of readUIMessageStream<UIMessage>({
      stream: await transport.sendMessages({
        chatId: "chat_1",
        messages: [],
        trigger: "submit-message",
        messageId: undefined,
        abortSignal: undefined,
      }),
      terminateOnError: true,
    })) {
      message = update;
    }
    expect(message!.parts.map((part) => part.type)).toEqual([
      "step-start",
      "tool-search",
      "step-start",
      "reasoning",
      "text",
    ]);
    expect(message!.parts[1]).toMatchObject({
      state: "output-available",
      callProviderMetadata: call,
    });
    expect(message!.parts[4]).toMatchObject({
      text: "Refunds take 5 days.",
      providerMetadata: { azure: { itemId: "msg_1" } },
    });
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

describe("toAiSdk5Chunk", () => {
  it("keeps the fields AI SDK 5 accepts", () => {
    expect(
      toAiSdk5Chunk({
        type: "tool-output-available",
        toolCallId: "call_1",
        output: [],
        providerMetadata: { azure: { itemId: "fc_1" } },
        toolMetadata: { source: "kb" },
        dynamic: true,
      }),
    ).toEqual({
      type: "tool-output-available",
      toolCallId: "call_1",
      output: [],
      dynamic: true,
    });
    expect(
      toAiSdk5Chunk({
        type: "text-end",
        id: "msg_1",
        citations: [],
        providerMetadata: { azure: { itemId: "msg_1" } },
      }),
    ).toEqual({
      type: "text-end",
      id: "msg_1",
      providerMetadata: { azure: { itemId: "msg_1" } },
    });
    expect(toAiSdk5Chunk({ type: "abort", reason: "AbortError" })).toEqual({
      type: "abort",
    });
  });

  it("leaves other chunks as they are", () => {
    const chunk = {
      type: "text-delta",
      id: "msg_1",
      delta: "Hi",
      providerMetadata: { azure: { itemId: "msg_1" } },
    } as const;
    expect(toAiSdk5Chunk(chunk)).toBe(chunk);
  });
});
