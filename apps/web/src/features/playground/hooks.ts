"use client";

import { isORPCErrorCode } from "@/lib/orpc";
import { useORPC } from "@/lib/orpc-provider";
import { useQuery } from "@tanstack/react-query";

import type { QueryVectorStoreResult } from "@agentset/engine";
import type { RerankingModel } from "@agentset/validation";

export interface PlaygroundSearch {
  namespaceId: string;
  query: string;
  topK: number;
  rerank: boolean;
  rerankModel: RerankingModel;
  rerankLimit: number;
}

/**
 * Chunks for the search playground (P8, counted against the organization's
 * search limit, RT-C5); runs once `query` is set. `rerankLimit` is clamped
 * to `topK`, which the API requires. The API returns the engine's results
 * unvalidated (no output schema, B-12).
 */
export function useSearch(search: PlaygroundSearch) {
  const orpc = useORPC();
  return useQuery(
    orpc.public.search.execute.queryOptions({
      input: {
        ...search,
        rerankLimit: Math.min(search.rerankLimit, search.topK),
      },
      enabled: search.query.length > 0,
      select: (results) => results as QueryVectorStoreResult["results"],
      refetchOnWindowFocus: false,
      staleTime: Infinity,
    }),
  );
}

/** The API's message when the organization is at its search limit (429), else null. */
export const searchLimitMessage = (error: unknown) =>
  isORPCErrorCode(error, "rate_limit_exceeded") ? error.message : null;
