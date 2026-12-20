"use client";

import { useTRPC } from "@/trpc/react";
import { useQuery } from "@tanstack/react-query";

import type { RerankingModel } from "@agentset/validation";

export interface PlaygroundSearch {
  namespaceId: string;
  query: string;
  topK: number;
  rerank: boolean;
  rerankModel: RerankingModel;
  rerankLimit: number;
}

/** Chunks for the search playground; runs once `query` is set. */
export function useSearch(search: PlaygroundSearch) {
  const trpc = useTRPC();
  return useQuery(
    trpc.search.search.queryOptions(search, {
      enabled: search.query.length > 0,
      refetchOnWindowFocus: false,
      staleTime: Infinity,
    }),
  );
}
