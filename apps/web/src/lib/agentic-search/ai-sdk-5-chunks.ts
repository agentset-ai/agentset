import type { UIMessageChunk } from "ai";

/**
 * The fields AI SDK 5 accepts on the chunks AI SDK 7 sends with more fields
 * (provider and tool metadata on tool chunks, the abort reason, citations).
 * AI SDK 5.0.121, which the dashboard and hosted chat ran before AI SDK 7,
 * parses every chunk with a strict schema and drops the whole answer on an
 * unknown field, and the stream's `x-vercel-ai-ui-message-stream: v1` header
 * stays the same: tabs opened before a deploy and AI SDK 5 `useChat` clients
 * of /api/hosting-chat keep working. The app reads none of the dropped fields
 * (the tool call's provider metadata, which a follow-up replays, is kept).
 */
const AI_SDK_5_FIELDS: Partial<
  Record<UIMessageChunk["type"], readonly string[]>
> = {
  "text-end": ["id", "providerMetadata"],
  "tool-input-start": ["toolCallId", "toolName", "providerExecuted", "dynamic"],
  "tool-input-available": [
    "toolCallId",
    "toolName",
    "input",
    "providerExecuted",
    "providerMetadata",
    "dynamic",
  ],
  "tool-input-error": [
    "toolCallId",
    "toolName",
    "input",
    "providerExecuted",
    "providerMetadata",
    "dynamic",
    "errorText",
  ],
  "tool-output-available": [
    "toolCallId",
    "output",
    "providerExecuted",
    "dynamic",
    "preliminary",
  ],
  "tool-output-error": [
    "toolCallId",
    "errorText",
    "providerExecuted",
    "dynamic",
  ],
  abort: [],
};

/** The chunk with only the fields AI SDK 5 accepts on it. */
export const toAiSdk5Chunk = <T extends UIMessageChunk>(chunk: T): T => {
  const fields = AI_SDK_5_FIELDS[chunk.type];
  if (!fields) return chunk;
  const source = chunk as Record<string, unknown>;
  const kept: Record<string, unknown> = { type: chunk.type };
  for (const field of fields) {
    if (source[field] !== undefined) kept[field] = source[field];
  }
  return kept as T;
};

/** Every chunk of a UI message stream as AI SDK 5 clients parse it. */
export const aiSdk5Chunks = <T extends UIMessageChunk>() =>
  new TransformStream<T, T>({
    transform(chunk, controller) {
      controller.enqueue(toAiSdk5Chunk(chunk));
    },
  });
