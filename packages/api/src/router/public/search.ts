import {
  getNamespaceEmbeddingModel,
  getNamespaceVectorStore,
  queryVectorStore,
} from "@agentset/engine";

import type { Principal } from "../../orpc/context";
import { AgentsetApiError } from "../../errors";
import { pub } from "../../orpc/base";
import { scopedNamespace } from "../../orpc/middleware/namespace";
import { incrementOrganizationSearchUsage } from "../../usage";

const PINECONE_PROVIDERS = new Set([
  "MANAGED_PINECONE",
  "MANAGED_PINECONE_OLD",
  "PINECONE",
]);

/**
 * Session callers (the playground) read their own writes: strong
 * consistency. API keys keep the store's default.
 */
const consistencyFor = (principal: Principal) =>
  principal.kind === "session" ? ("strong" as const) : undefined;

/**
 * P8. The search quota (429) runs before the body is read
 * (`legacy.preValidation`). The engine results are returned as they are:
 * no output schema, never validated (B-12). Each search adds one to the
 * organization's `searchUsage` after the response.
 */
const execute = pub.search.execute.handler(async ({ input, context }) => {
  const namespace = scopedNamespace(context);
  const provider = namespace.vectorStoreConfig?.provider;

  if (
    input.mode === "keyword" &&
    provider &&
    PINECONE_PROVIDERS.has(provider)
  ) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Keyword search is not enabled for this namespace",
    });
  }

  const [embeddingModel, vectorStore] = await Promise.all([
    getNamespaceEmbeddingModel(namespace, "query"),
    getNamespaceVectorStore(namespace, context.tenantId),
  ]);

  // always an array (the legacy "Failed to parse vector store results" 500
  // was unreachable)
  const { results } = await queryVectorStore({
    embeddingModel,
    vectorStore,
    query: input.query,
    mode: input.mode,
    topK: input.topK,
    minScore: input.minScore,
    filter: input.filter,
    includeMetadata: input.includeMetadata,
    includeRelationships: input.includeRelationships,
    rerank: input.rerank
      ? { model: input.rerankModel, limit: input.rerankLimit }
      : false,
    consistency: consistencyFor(context.principal),
  });

  incrementOrganizationSearchUsage(context.organization.id);

  return results;
});

export const search = { execute };
