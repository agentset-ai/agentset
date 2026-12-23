/**
 * The UI message chunk schema of AI SDK 5.0.121 (`uiMessageChunkSchema`,
 * src/ui-message-stream/ui-message-chunks.ts), which the dashboard and hosted
 * chat ran before AI SDK 7: strict objects, so a field it doesn't know fails
 * the chunk and the answer.
 */
import { z } from "zod/v4";

const providerMetadata = z
  .record(z.string(), z.record(z.string(), z.unknown()))
  .optional();

export const aiSdk5ChunkSchema = z.union([
  z.strictObject({
    type: z.literal("text-start"),
    id: z.string(),
    providerMetadata,
  }),
  z.strictObject({
    type: z.literal("text-delta"),
    id: z.string(),
    delta: z.string(),
    providerMetadata,
  }),
  z.strictObject({
    type: z.literal("text-end"),
    id: z.string(),
    providerMetadata,
  }),
  z.strictObject({ type: z.literal("error"), errorText: z.string() }),
  z.strictObject({
    type: z.literal("tool-input-start"),
    toolCallId: z.string(),
    toolName: z.string(),
    providerExecuted: z.boolean().optional(),
    dynamic: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("tool-input-delta"),
    toolCallId: z.string(),
    inputTextDelta: z.string(),
  }),
  z.strictObject({
    type: z.literal("tool-input-available"),
    toolCallId: z.string(),
    toolName: z.string(),
    input: z.unknown(),
    providerExecuted: z.boolean().optional(),
    providerMetadata,
    dynamic: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("tool-input-error"),
    toolCallId: z.string(),
    toolName: z.string(),
    input: z.unknown(),
    providerExecuted: z.boolean().optional(),
    providerMetadata,
    dynamic: z.boolean().optional(),
    errorText: z.string(),
  }),
  z.strictObject({
    type: z.literal("tool-output-available"),
    toolCallId: z.string(),
    output: z.unknown(),
    providerExecuted: z.boolean().optional(),
    dynamic: z.boolean().optional(),
    preliminary: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("tool-output-error"),
    toolCallId: z.string(),
    errorText: z.string(),
    providerExecuted: z.boolean().optional(),
    dynamic: z.boolean().optional(),
  }),
  z.strictObject({
    type: z.literal("reasoning-start"),
    id: z.string(),
    providerMetadata,
  }),
  z.strictObject({
    type: z.literal("reasoning-delta"),
    id: z.string(),
    delta: z.string(),
    providerMetadata,
  }),
  z.strictObject({
    type: z.literal("reasoning-end"),
    id: z.string(),
    providerMetadata,
  }),
  z.strictObject({
    type: z.literal("source-url"),
    sourceId: z.string(),
    url: z.string(),
    title: z.string().optional(),
    providerMetadata,
  }),
  z.strictObject({
    type: z.literal("source-document"),
    sourceId: z.string(),
    mediaType: z.string(),
    title: z.string(),
    filename: z.string().optional(),
    providerMetadata,
  }),
  z.strictObject({
    type: z.literal("file"),
    url: z.string(),
    mediaType: z.string(),
    providerMetadata,
  }),
  z.strictObject({
    type: z.custom<`data-${string}`>(
      (value) => typeof value === "string" && value.startsWith("data-"),
    ),
    id: z.string().optional(),
    data: z.unknown(),
    transient: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal("start-step") }),
  z.strictObject({ type: z.literal("finish-step") }),
  z.strictObject({
    type: z.literal("start"),
    messageId: z.string().optional(),
    messageMetadata: z.unknown().optional(),
  }),
  z.strictObject({
    type: z.literal("finish"),
    finishReason: z
      .enum([
        "stop",
        "length",
        "content-filter",
        "tool-calls",
        "error",
        "other",
        "unknown",
      ])
      .optional(),
    messageMetadata: z.unknown().optional(),
  }),
  z.strictObject({ type: z.literal("abort") }),
  z.strictObject({
    type: z.literal("message-metadata"),
    messageMetadata: z.unknown(),
  }),
]);
