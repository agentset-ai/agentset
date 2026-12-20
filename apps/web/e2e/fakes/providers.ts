/**
 * Model providers and vector stores, on the wire formats their SDKs parse:
 * Azure OpenAI (embeddings, Responses API incl. streaming, chat
 * completions), Cohere v2 rerank (direct + Azure AI Foundry), ZeroEntropy
 * rerank, Turbopuffer v2 namespaces, Pinecone data plane.
 */
import type { ServerResponse } from "node:http";

import type {
  ChatTurn,
  FakeCall,
  FakeState,
  Handler,
  VectorRow,
} from "./state";
import { vectorNamespace } from "./services";
import { embed, send } from "./state";

export const DEFAULT_CHAT_REPLY = "E2E answer from the mock model.";

const record = (
  state: FakeState,
  call: FakeCall,
  provider: string,
  operation: string,
) => {
  let body: unknown;
  try {
    body = call.json();
  } catch {
    body = call.body.toString();
  }
  state.providerCalls.push({
    provider,
    operation,
    host: call.host,
    path: call.url.pathname,
    body,
  });
};

/**
 * `[e2e-delay:<ms>]` anywhere in a streamed request (a chat message): the
 * pause between its events, so tests can tell a stream from a buffered body.
 */
const streamDelay = (call: FakeCall) =>
  Number(/\[e2e-delay:(\d+)\]/.exec(call.body.toString())?.[1] ?? 0);

/**
 * `[e2e-script:<token>]` anywhere in a chat request: the next turn of the
 * script queued under that token (fakes.scriptChat), so parallel tests don't
 * share replies; the default reply once the script runs out. Without a
 * token: the shared reply queue, then the default reply.
 */
const nextTurn = (state: FakeState, call: FakeCall): ChatTurn => {
  const token = /\[e2e-script:([\w-]+)\]/.exec(call.body.toString())?.[1];
  if (token) {
    return (
      state.chatScripts.get(token)?.shift() ?? { text: DEFAULT_CHAT_REPLY }
    );
  }
  return { text: state.chatReplies.shift() ?? DEFAULT_CHAT_REPLY };
};

const sse = (
  res: ServerResponse,
  events: unknown[],
  { done = false, delayMs = 0 } = {},
) => {
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const lines = events.map((event) => `data: ${JSON.stringify(event)}\n\n`);
  if (done) lines.push("data: [DONE]\n\n");
  if (!delayMs) {
    for (const line of lines) res.write(line);
    res.end();
    return;
  }
  void (async () => {
    for (const line of lines) {
      res.write(line);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
    res.end();
  })();
};

const words = (text: string) => text.split(/(?<= )/);

// ---------- Azure OpenAI ----------
const azure: Handler = (state, call, res) => {
  if (!call.host.endsWith(".openai.azure.com")) return false;
  const { pathname } = call.url;
  const now = Math.floor(Date.now() / 1000);

  if (pathname.endsWith("/embeddings")) {
    record(state, call, "azure", "embeddings");
    const body = call.json<{
      input: string | string[];
      model?: string;
      dimensions?: number;
    }>();
    const inputs = Array.isArray(body.input) ? body.input : [body.input];
    send(res, 200, {
      object: "list",
      model: body.model ?? "text-embedding-3-large",
      data: inputs.map((text, index) => ({
        object: "embedding",
        index,
        embedding: embed(text, body.dimensions ?? 8),
      })),
      usage: { prompt_tokens: inputs.length, total_tokens: inputs.length },
    });
    return true;
  }

  const reply = () => state.chatReplies.shift() ?? DEFAULT_CHAT_REPLY;

  if (pathname.endsWith("/responses")) {
    record(state, call, "azure", "responses");
    const body = call.json<{ model?: string; stream?: boolean }>();
    const model = body.model ?? "gpt-e2e";
    const id = state.nextId("resp_e2e");
    const turn = nextTurn(state, call);
    if ("tool" in turn) {
      // streamed only (the chat routes): the call's arguments in two deltas
      const item = {
        type: "function_call",
        id: state.nextId("fc_e2e"),
        call_id: state.nextId("call_e2e"),
        name: turn.tool,
      };
      const args = JSON.stringify(turn.input);
      const half = Math.ceil(args.length / 2);
      const events = [
        { type: "response.created", response: { id, created_at: now, model } },
        {
          type: "response.output_item.added",
          output_index: 0,
          item: { ...item, arguments: "", status: "in_progress" },
        },
        ...[args.slice(0, half), args.slice(half)].map((delta) => ({
          type: "response.function_call_arguments.delta",
          item_id: item.id,
          output_index: 0,
          delta,
        })),
        {
          type: "response.output_item.done",
          output_index: 0,
          item: { ...item, arguments: args, status: "completed" },
        },
        {
          type: "response.completed",
          response: {
            incomplete_details: null,
            usage: {
              input_tokens: 10,
              input_tokens_details: { cached_tokens: 0 },
              output_tokens: 5,
              output_tokens_details: { reasoning_tokens: 0 },
            },
          },
        },
      ];
      sse(res, events, { delayMs: streamDelay(call) });
      return true;
    }
    const messageId = state.nextId("msg_e2e");
    const { text } = turn;
    const usage = {
      input_tokens: 10,
      input_tokens_details: { cached_tokens: 0 },
      output_tokens: words(text).length,
      output_tokens_details: { reasoning_tokens: 0 },
    };
    if (!body.stream) {
      send(res, 200, {
        id,
        created_at: now,
        model,
        status: "completed",
        incomplete_details: null,
        output: [
          {
            type: "message",
            role: "assistant",
            id: messageId,
            status: "completed",
            content: [{ type: "output_text", text, annotations: [] }],
          },
        ],
        usage,
      });
      return true;
    }
    const events = [
      { type: "response.created", response: { id, created_at: now, model } },
      {
        type: "response.output_item.added",
        output_index: 0,
        item: { type: "message", id: messageId },
      },
      ...words(text).map((delta) => ({
        type: "response.output_text.delta",
        item_id: messageId,
        delta,
      })),
      {
        type: "response.output_item.done",
        output_index: 0,
        item: { type: "message", id: messageId },
      },
      {
        type: "response.completed",
        response: { incomplete_details: null, usage },
      },
    ];
    sse(res, events, { delayMs: streamDelay(call) });
    return true;
  }

  if (pathname.endsWith("/chat/completions")) {
    record(state, call, "azure", "chat");
    const body = call.json<{ model?: string; stream?: boolean }>();
    const model = body.model ?? "gpt-e2e";
    const id = state.nextId("chatcmpl_e2e");
    const text = reply();
    const usage = {
      prompt_tokens: 10,
      completion_tokens: words(text).length,
      total_tokens: 10 + words(text).length,
    };
    if (!body.stream) {
      send(res, 200, {
        id,
        object: "chat.completion",
        created: now,
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: text },
            finish_reason: "stop",
          },
        ],
        usage,
      });
      return true;
    }
    const chunk = (delta: object, finish: string | null) => ({
      id,
      object: "chat.completion.chunk",
      created: now,
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    });
    sse(
      res,
      [
        chunk({ role: "assistant", content: "" }, null),
        ...words(text).map((content) => chunk({ content }, null)),
        { ...chunk({}, "stop"), usage },
      ],
      { done: true, delayMs: streamDelay(call) },
    );
    return true;
  }
  return false;
};

// ---------- rerankers ----------
const rerankResults = (documents: unknown[], topN?: number) =>
  documents
    .map((_, index) => ({ index, relevance_score: 1 - index * 0.01 }))
    .slice(0, topN ?? documents.length);

const cohere: Handler = (state, call, res) => {
  const isCohereHost =
    call.host === "api.cohere.com" ||
    call.host === "api.cohere.ai" ||
    call.host.endsWith(".services.ai.azure.com");
  if (!isCohereHost || !call.url.pathname.endsWith("/rerank")) return false;
  record(state, call, "cohere", "rerank");
  const body = call.json<{ documents: unknown[]; top_n?: number }>();
  send(res, 200, {
    id: state.nextId("rerank_e2e"),
    results: rerankResults(body.documents, body.top_n),
    meta: { api_version: { version: "2" }, billed_units: { search_units: 1 } },
  });
  return true;
};

const zeroEntropy: Handler = (state, call, res) => {
  if (call.host !== "api.zeroentropy.dev") return false;
  record(state, call, "zeroentropy", "rerank");
  const body = call.json<{ documents: unknown[]; top_n?: number }>();
  send(res, 200, { results: rerankResults(body.documents, body.top_n) });
  return true;
};

// ---------- vector stores ----------
const queryRows = (
  rows: VectorRow[],
  query: {
    top_k?: number;
    rank_by?: unknown[];
    exclude_attributes?: string[];
    include_attributes?: string[];
  },
) => {
  const [attribute, kind, value] = query.rank_by ?? [];
  let ranked = rows;
  if (kind === "BM25" && typeof value === "string") {
    const terms = value.toLowerCase().split(/\s+/).filter(Boolean);
    ranked = rows.filter((row) =>
      terms.some((term) =>
        String(row.text ?? "")
          .toLowerCase()
          .includes(term),
      ),
    );
  } else if (typeof kind === "string" && kind !== "ANN" && attribute) {
    ranked = [...rows].sort((a, b) =>
      String(a[attribute as string]).localeCompare(
        String(b[attribute as string]),
      ),
    );
    if (kind === "desc") ranked.reverse();
  }
  return ranked.slice(0, query.top_k ?? 10).map((row, i) => {
    let out: Record<string, unknown> = { ...row };
    if (query.include_attributes) {
      out = Object.fromEntries(
        Object.entries(row).filter(([k]) =>
          query.include_attributes!.includes(k),
        ),
      );
      out.id = row.id;
    }
    for (const key of query.exclude_attributes ?? []) delete out[key];
    delete out.vector;
    return kind === "ANN" ? { ...out, $dist: 0.1 + i * 0.01 } : out;
  });
};

const turbopuffer: Handler = (state, call, res) => {
  if (!call.host.endsWith(".turbopuffer.com")) return false;
  const match = /^\/v[12]\/namespaces\/([^/]+)(\/[^/?]+)?$/.exec(
    call.url.pathname,
  );
  if (!match) return false;
  const namespace = decodeURIComponent(match[1]!);
  const action = match[2];
  const store = vectorNamespace(state, namespace);
  const performance = { server_total_ms: 1, query_execution_ms: 1 };
  const billing = {
    billable_logical_bytes_queried: 0,
    billable_logical_bytes_returned: 0,
  };

  if (action === "/query") {
    if (call.url.searchParams.get("stainless_overload") === "multiQuery") {
      record(state, call, "turbopuffer", "multiQuery");
      const { queries } = call.json<{
        queries: Parameters<typeof queryRows>[1][];
      }>();
      send(res, 200, {
        results: queries.map((q) => ({
          rows: queryRows([...store.values()], q),
        })),
        performance,
        billing,
      });
      return true;
    }
    record(state, call, "turbopuffer", "query");
    send(res, 200, {
      rows: queryRows([...store.values()], call.json()),
      performance,
      billing,
    });
    return true;
  }
  if (action === "/hint_cache_warm") {
    record(state, call, "turbopuffer", "hintCacheWarm");
    send(res, 200, { status: "ACCEPTED", message: "e2e" });
    return true;
  }
  if (!action && call.method === "DELETE") {
    record(state, call, "turbopuffer", "deleteAll");
    state.vectors.delete(namespace);
    send(res, 200, { status: "OK" });
    return true;
  }
  if (!action && call.method === "POST") {
    record(state, call, "turbopuffer", "write");
    const body = call.json<{
      upsert_rows?: VectorRow[];
      deletes?: (string | number)[];
      delete_by_filter?: unknown;
    }>();
    for (const row of body.upsert_rows ?? []) store.set(String(row.id), row);
    for (const id of body.deletes ?? []) store.delete(String(id));
    const affected =
      (body.upsert_rows?.length ?? 0) + (body.deletes?.length ?? 0);
    send(res, 200, {
      status: "OK",
      message: "e2e",
      rows_affected: affected,
      rows_deleted: body.deletes?.length ?? 0,
      billing: { billable_logical_bytes_written: 0 },
    });
    return true;
  }
  return false;
};

const pinecone: Handler = (state, call, res) => {
  if (!call.host.includes("pinecone")) return false;
  const { pathname } = call.url;
  record(state, call, "pinecone", pathname);
  if (pathname === "/query") {
    send(res, 200, { matches: [], namespace: "", usage: { readUnits: 1 } });
  } else if (pathname === "/vectors/upsert") {
    const { vectors } = call.json<{ vectors: unknown[] }>();
    send(res, 200, { upsertedCount: vectors.length });
  } else if (pathname === "/describe_index_stats") {
    send(res, 200, { namespaces: {}, dimension: 8, totalVectorCount: 0 });
  } else {
    send(res, 200, {});
  }
  return true;
};

export const handleProvider = async (
  state: FakeState,
  call: FakeCall,
  res: ServerResponse,
) => {
  for (const handler of [azure, cohere, zeroEntropy, turbopuffer, pinecone]) {
    if (await handler(state, call, res)) return true;
  }
  return false;
};
