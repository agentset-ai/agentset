import type { SearchToolConfig } from "@/lib/agentic-search/tools";
import { agenticSearchPipeline } from "@/lib/agentic-search";
import { agenticTools } from "@/lib/agentic-search/tools";
import { AgentsetApiError } from "@/lib/api/errors";
import { withPublicApiHandler } from "@/lib/api/handler/public";
import { hostingAuth } from "@/lib/api/hosting-auth";
import {
  checkHostingSearchQuota,
  limitHostingVisitor,
} from "@/lib/api/hosting-limits";
import { parseRequestBody } from "@/lib/api/utils";
import { waitUntil } from "@vercel/functions";
import { convertToModelMessages, pruneMessages } from "ai";

import { db } from "@agentset/db/client";
import {
  getNamespaceEmbeddingModel,
  getNamespaceLanguageModel,
  getNamespaceVectorStore,
} from "@agentset/engine";

import type { RouteAuth } from "./types";
import { hostingChatSchema } from "./hosting-chat-schema";

const incrementUsage = (namespaceId: string, queries: number) => {
  waitUntil(
    (async () => {
      // track usage
      await db.namespace.update({
        where: {
          id: namespaceId,
        },
        data: {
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

const getHosting = async (namespaceId: string) => {
  return db.hosting.findFirst({
    where: {
      namespaceId,
    },
    select: {
      id: true,
      systemPrompt: true,
      rerankConfig: true,
      llmConfig: true,
      topK: true,
      protected: true,
      allowedEmails: true,
      allowedEmailDomains: true,
      domain: { select: { slug: true } },
      namespace: {
        select: {
          id: true,
          vectorStoreConfig: true,
          embeddingConfig: true,
          organization: {
            select: {
              plan: true,
              searchUsage: true,
              searchLimit: true,
            },
          },
        },
      },
    },
  });
};

/**
 * POST /api/hosting-chat?namespaceId=…: a hosting's chat on any host,
 * anonymous for a public hosting, else a session allowed by the hosting
 * (lists or membership); visitor rate limit and the organization's search
 * quota. An AI SDK UI message stream, up to the function's `maxDuration`.
 */
export const createHostingChatRoute = ({
  getSessionForHost,
}: Pick<RouteAuth, "getSessionForHost">) =>
  withPublicApiHandler(async ({ req, searchParams, headers }) => {
    const body = await hostingChatSchema.parseAsync(
      await parseRequestBody(req),
    );

    if (body.messages.length === 0 || body.messages.length > 50) {
      throw new AgentsetApiError({
        code: "bad_request",
        message: "Messages must contain between 1 and 50 messages",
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

    const namespaceId = searchParams.namespaceId;
    if (!namespaceId) {
      throw new AgentsetApiError({
        code: "bad_request",
        message: "Namespace ID is required",
      });
    }

    const hosting = await getHosting(namespaceId);
    if (!hosting) {
      throw new AgentsetApiError({
        code: "not_found",
        message: "Hosting not found",
      });
    }

    await hostingAuth(req, hosting, getSessionForHost);

    await limitHostingVisitor(req, "hosting-chat", hosting.id);
    checkHostingSearchQuota(hosting.namespace.organization);

    const languageModel = getNamespaceLanguageModel(hosting.llmConfig?.model);
    const [vectorStore, embeddingModel] = await Promise.all([
      getNamespaceVectorStore(hosting.namespace),
      getNamespaceEmbeddingModel(hosting.namespace, "query"),
    ]);

    const rerankLimit = Math.min(
      hosting.rerankConfig?.limit ?? 15,
      hosting.topK,
    );
    const searchConfig: SearchToolConfig = {
      topK: hosting.topK,
      keywordTopK: rerankLimit,
      rerank: { model: hosting.rerankConfig?.model, limit: rerankLimit },
    };

    return agenticSearchPipeline({
      languageModel,
      // stored default/null resolves to the agentic prompt; custom prompts
      // get the platform citation contract appended inside the pipeline
      systemPrompt: hosting.systemPrompt,
      messages,
      context: {
        vectorStore,
        embeddingModel,
        search: searchConfig,
      },
      abortSignal: req.signal,
      afterRun: (totalQueries) => {
        incrementUsage(hosting.namespace.id, Math.max(totalQueries, 1));
      },
      headers,
    });
  });
