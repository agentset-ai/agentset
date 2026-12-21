import { agenticSearch } from "@/lib/agentic/search";
import { hostingAuth } from "@/lib/api/hosting-auth";
import { makeApiSuccessResponse } from "@/lib/api/response";
import { parseRequestBody } from "@/lib/api/utils";

import { AgentsetApiError } from "@agentset/api/errors";
import {
  checkHostingSearchQuota,
  limitHostingVisitor,
} from "@agentset/api/hosting/limits";
import { incrementSearchUsage } from "@agentset/api/usage";
import { db } from "@agentset/db/client";
import {
  getNamespaceEmbeddingModel,
  getNamespaceLanguageModel,
  getNamespaceVectorStore,
} from "@agentset/engine";

import type { RouteAuth } from "./types";
import { withPublicApiHandler } from "./handlers";
import { hostingSearchSchema } from "./hosting-search-schema";

/**
 * POST /api/hosting-search?namespaceId=…: a hosting's search page (JSON),
 * same access rules as the hosting chat, when search is enabled.
 */
export const createHostingSearchRoute = ({
  getSessionForHost,
}: Pick<RouteAuth, "getSessionForHost">) =>
  withPublicApiHandler(async ({ req, searchParams }) => {
    const body = await hostingSearchSchema.parseAsync(
      await parseRequestBody(req),
    );

    const namespaceId = searchParams.namespaceId;
    if (!namespaceId) {
      throw new AgentsetApiError({
        code: "bad_request",
        message: "Namespace ID is required",
      });
    }

    const hosting = await db.hosting.findFirst({
      where: {
        namespaceId,
      },
      select: {
        id: true,
        protected: true,
        allowedEmails: true,
        allowedEmailDomains: true,
        domain: { select: { slug: true } },
        searchEnabled: true,
        rerankConfig: true,
        llmConfig: true,
        topK: true,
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

    if (!hosting) {
      throw new AgentsetApiError({
        code: "not_found",
        message: "Hosting not found",
      });
    }

    await hostingAuth(req, hosting, getSessionForHost);

    if (!hosting.searchEnabled) {
      throw new AgentsetApiError({
        code: "forbidden",
        message: "Search is disabled for this hosting",
      });
    }

    await limitHostingVisitor(req, "hosting-search", hosting.id);
    checkHostingSearchQuota(hosting.namespace.organization);

    const languageModel = getNamespaceLanguageModel(hosting.llmConfig?.model);
    const [vectorStore, embeddingModel] = await Promise.all([
      getNamespaceVectorStore(hosting.namespace),
      getNamespaceEmbeddingModel(hosting.namespace, "query"),
    ]);

    const result = await agenticSearch({
      model: languageModel,
      queryOptions: {
        embeddingModel,
        vectorStore,
        topK: hosting.topK,
        rerank: {
          model: hosting.rerankConfig?.model,
          limit: hosting.rerankConfig?.limit ?? 15,
        },
        includeMetadata: true,
      },
      messages: [
        {
          role: "user",
          content: body.query,
        },
      ],
    });

    incrementSearchUsage(hosting.namespace.id, result.totalQueries);

    return makeApiSuccessResponse({
      data: {
        totalQueries: result.totalQueries,
        queries: result.queries,
        chunks: Object.values(result.chunks),
      },
    });
  });
