import type { SearchToolConfig } from "@/lib/agentic-search/tools";
import { agenticSearchPipeline } from "@/lib/agentic-search";
import { agenticTools } from "@/lib/agentic-search/tools";
import { AgentsetApiError } from "@/lib/api/errors";
import { withAuthApiHandler } from "@/lib/api/handler";
import { parseRequestBody } from "@/lib/api/utils";
import { waitUntil } from "@vercel/functions";
import { convertToModelMessages, pruneMessages } from "ai";

import { db } from "@agentset/db/client";
import { NamespaceStatus } from "@agentset/db/enums";
import {
  getNamespaceEmbeddingModel,
  getNamespaceLanguageModel,
  getNamespaceVectorStore,
} from "@agentset/engine";

import type { RouteAuth } from "./types";
import { chatSchema } from "./chat-schema";

const incrementUsage = (namespaceId: string, queries: number) => {
  waitUntil(
    (async () => {
      // track usage
      await db.namespace.update({
        where: {
          id: namespaceId,
        },
        data: {
          totalPlaygroundUsage: { increment: 1 },
          organization: {
            update: {
              searchUsage: { increment: queries },
            },
          },
        },
      });
    })(),
  );
};

/**
 * POST /api/chat?namespaceId=…: the playground's agentic chat (session,
 * member of the namespace's organization), an AI SDK UI message stream.
 * Runs up to the function's `maxDuration` (300 s: tool-calling steps).
 */
export const createChatRoute = ({
  getAppSession,
}: Pick<RouteAuth, "getAppSession">) =>
  withAuthApiHandler(
    async ({ req, namespace, tenantId, headers }) => {
      // any org member can chat, but only with active namespaces
      if (namespace.status !== NamespaceStatus.ACTIVE) {
        throw new AgentsetApiError({
          code: "not_found",
          message: "Namespace not found",
        });
      }

      const body = await chatSchema.parseAsync(await parseRequestBody(req));

      if (body.messages.length === 0) {
        throw new AgentsetApiError({
          code: "bad_request",
          message: "Messages must contain at least one message",
        });
      }

      const converted = convertToModelMessages(body.messages, {
        tools: agenticTools,
        ignoreIncompleteToolCalls: true,
      });
      // tool results and reasoning from previous turns don't inform future
      // answers (the model re-searches); prune them to keep the context small.
      // Continuation payloads (trailing assistant/tool messages) are left
      // untouched: their kept tool calls need the paired reasoning items for
      // the Responses API replay.
      const messages =
        converted.at(-1)?.role === "user"
          ? pruneMessages({
              messages: converted,
              reasoning: "before-last-message",
              toolCalls: "before-last-message",
            })
          : converted;

      const languageModel = getNamespaceLanguageModel(body.llmModel);
      const [vectorStore, embeddingModel] = await Promise.all([
        getNamespaceVectorStore(namespace, tenantId),
        getNamespaceEmbeddingModel(namespace, "query"),
      ]);

      // accurate: rerank semantic searches (fetch topK, keep rerankLimit)
      // fast: skip reranking and fetch fewer chunks
      const rerankLimit = Math.min(body.rerankLimit, body.topK);
      const searchConfig: SearchToolConfig =
        body.mode === "fast"
          ? {
              topK: rerankLimit,
              keywordTopK: rerankLimit,
              rerank: false,
            }
          : {
              topK: body.topK,
              keywordTopK: rerankLimit,
              rerank: { model: body.rerankModel, limit: rerankLimit },
            };

      return agenticSearchPipeline({
        languageModel,
        systemPrompt: body.systemPrompt,
        messages,
        temperature: body.temperature,
        context: {
          vectorStore,
          embeddingModel,
          search: searchConfig,
        },
        abortSignal: req.signal,
        afterRun: (totalQueries) => {
          incrementUsage(namespace.id, Math.max(totalQueries, 1));
        },
        headers,
      });
    },
    { getAppSession },
  );
