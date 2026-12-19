import type { OperationCases } from "../types";
import {
  json,
  JSON_HEADERS,
  malformedBodyCases,
  namespaceAccessCases,
  NS,
} from "./helpers";

const base = {
  method: "POST",
  path: `${NS}/search`,
  headers: JSON_HEADERS,
} as const;
const query = "what is agentset";

// Not reachable, so no case: "Failed to parse vector store results" (500).
// queryVectorStore always returns a results array (Turbopuffer rows default
// to [], Pinecone matches are filtered), never null.

export const search: OperationCases = {
  op: "search",
  cases: [
    {
      ...base,
      name: "semantic",
      title:
        "defaults: semantic, reranked, metadata; usage +1 after the response",
      body: json({ query }),
    },
    {
      ...base,
      name: "no-rerank",
      title: "rerank false",
      body: json({ query, rerank: false }),
    },
    {
      ...base,
      name: "top-k-rerank-limit",
      title: "topK + rerankLimit",
      body: json({ query, topK: 3, rerankLimit: 2 }),
    },
    {
      ...base,
      name: "zeroentropy-reranker",
      title: "ZeroEntropy reranker (US); not offered on EU -> 422",
      body: json({ query, rerankModel: "zeroentropy:zerank-1" }),
    },
    {
      ...base,
      name: "without-metadata",
      title: "includeMetadata false",
      body: json({ query, includeMetadata: false }),
    },
    {
      ...base,
      name: "relationships",
      title: "includeRelationships true",
      body: json({ query, includeRelationships: true, rerank: false }),
    },
    {
      ...base,
      name: "filter",
      title: "metadata filter is translated for the store",
      body: json({ query, filter: { category: "concepts" }, rerank: false }),
    },
    {
      ...base,
      name: "min-score",
      title: "minScore drops weak semantic matches",
      body: json({ query, minScore: 0.9, rerank: false }),
    },
    {
      ...base,
      name: "keyword",
      title: "keyword mode: raw BM25 scores (B-12)",
      ref: "B-12",
      body: json({ query: "chunks", mode: "keyword", rerank: false }),
    },
    {
      ...base,
      name: "keyword-filter-ignored",
      title: "keywordFilter is accepted and ignored",
      body: json({ query, keywordFilter: "finance", rerank: false }),
    },
    {
      ...base,
      name: "empty-query",
      title: "empty query string is allowed",
      body: json({ query: "", rerank: false }),
    },
    {
      ...base,
      name: "top-k-non-integer",
      title: "topK is not integer-checked",
      body: json({ query, topK: 2.5, rerank: false }),
    },
    {
      ...base,
      name: "tenant",
      title: "x-tenant-id searches the tenant's rows",
      headers: { ...JSON_HEADERS, "x-tenant-id": "t1" },
      body: json({ query: "onboarding", rerank: false }),
    },
    {
      ...base,
      name: "pinecone",
      title: "semantic search on own Pinecone",
      path: "/v1/namespace/nspinecone/search",
      body: json({ query, rerank: false }),
    },
    {
      ...base,
      name: "pinecone-keyword",
      title: "keyword mode on Pinecone -> 400",
      path: "/v1/namespace/nspinecone/search",
      body: json({ query, mode: "keyword" }),
    },
    {
      ...base,
      name: "managed-store",
      title: "null config = managed Turbopuffer: works on US, 400 on EU",
      path: "/v1/namespace/nsmanaged/search",
      body: json({ query, rerank: false }),
    },
    {
      ...base,
      name: "missing-query",
      title: "missing query -> 422",
      body: "{}",
    },
    {
      ...base,
      name: "top-k-zero",
      title: "topK 0 -> 422",
      body: json({ query, topK: 0 }),
    },
    {
      ...base,
      name: "rerank-limit-above-top-k",
      title: "rerankLimit > topK -> 422",
      body: json({ query, topK: 2, rerankLimit: 5 }),
    },
    {
      ...base,
      name: "bad-mode",
      title: "unknown mode -> 422",
      body: json({ query, mode: "hybrid" }),
    },
    ...malformedBodyCases(base),
    {
      ...base,
      name: "quota-exceeded",
      title: "monthly retrievals used up -> 429 before body validation",
      path: "/v1/namespace/nsfull/search",
      auth: "full",
      body: "{}",
    },
    {
      ...base,
      name: "quota-singular",
      title: "limit of 1 -> singular 'retrieval'",
      path: "/v1/namespace/nsone/search",
      auth: "one",
      body: json({ query }),
    },
    {
      ...base,
      name: "free-plan",
      title: "free org under its quota",
      path: "/v1/namespace/nsfree/search",
      auth: "free",
      body: json({ query, rerank: false }),
    },
    ...namespaceAccessCases("POST", "/search", json({ query })),
  ],
};
