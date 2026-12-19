import type { OperationCases } from "../types";
import { PINECONE_HOST } from "../world";
import { json, JSON_HEADERS, malformedBodyCases } from "./helpers";

const base = {
  method: "POST",
  path: "/v1/namespace",
  headers: JSON_HEADERS,
} as const;

const TURBOPUFFER_EU = {
  provider: "TURBOPUFFER",
  apiKey: "tpuf-new-key",
  region: "aws-eu-central-1",
};

const engineSetup = (dimension: number) => async () => {
  const { engineProviders } = await import("@agentset/test-utils/fakes");
  engineProviders.pineconeDimensions.set(PINECONE_HOST, dimension);
};

export const createNamespace: OperationCases = {
  op: "createNamespace",
  cases: [
    {
      ...base,
      name: "defaults",
      title: "name + slug on managed defaults -> 201, nothing stored (B-6)",
      regions: ["us"],
      ref: "B-6",
      body: json({ name: "Guides", slug: "guides" }),
    },
    {
      ...base,
      name: "own-turbopuffer",
      title: "own EU Turbopuffer -> 201 (US validates then drops it, B-6)",
      ref: "B-6",
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: TURBOPUFFER_EU,
      }),
    },
    {
      ...base,
      name: "own-pinecone",
      title: "own Pinecone with matching dimensions -> 201",
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: {
          provider: "PINECONE",
          apiKey: "pc-new-key",
          indexHost: PINECONE_HOST,
        },
      }),
    },
    {
      ...base,
      name: "slug-normalized",
      title: "slug goes through toSlug",
      body: json({
        name: "Guides",
        slug: "My Guides!!",
        vectorStoreConfig: TURBOPUFFER_EU,
      }),
    },
    {
      ...base,
      name: "slug-taken",
      title: "slug already used in the org -> 409",
      body: json({
        name: "Docs",
        slug: "docs",
        vectorStoreConfig: TURBOPUFFER_EU,
      }),
    },
    {
      ...base,
      name: "missing-name",
      title: "missing name -> 422",
      body: json({ slug: "guides", vectorStoreConfig: TURBOPUFFER_EU }),
    },
    {
      ...base,
      name: "name-too-long",
      title: "65-char name -> 422",
      body: json({
        name: "n".repeat(65),
        slug: "guides",
        vectorStoreConfig: TURBOPUFFER_EU,
      }),
    },
    {
      ...base,
      name: "slug-too-short",
      title: "1-char slug -> 422",
      body: json({
        name: "Guides",
        slug: "g",
        vectorStoreConfig: TURBOPUFFER_EU,
      }),
    },
    {
      ...base,
      name: "unknown-keys-stripped",
      title: "unknown body keys are ignored",
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: TURBOPUFFER_EU,
        organizationId: "orgother",
        status: "DELETING",
      }),
    },
    {
      ...base,
      name: "form-content-type",
      title: "JSON sent as form-urlencoded is still parsed",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: TURBOPUFFER_EU,
      }),
    },
    ...malformedBodyCases(base),
    {
      ...base,
      name: "vector-store-rejected-key",
      title: "store refuses the key -> 400",
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: { ...TURBOPUFFER_EU, apiKey: "invalid-key" },
      }),
    },
    {
      ...base,
      name: "dimension-mismatch",
      title: "Pinecone index dimension differs from the model -> 400",
      setup: engineSetup(1536),
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: {
          provider: "PINECONE",
          apiKey: "pc-new-key",
          indexHost: PINECONE_HOST,
        },
      }),
    },
    {
      ...base,
      name: "embedding-rejected-key",
      title: "embedding provider refuses the key -> 400",
      regions: ["us"],
      body: json({
        name: "Guides",
        slug: "guides",
        embeddingConfig: {
          provider: "OPENAI",
          model: "text-embedding-3-small",
          apiKey: "invalid-key",
        },
        vectorStoreConfig: TURBOPUFFER_EU,
      }),
    },
    {
      ...base,
      name: "managed-pinecone",
      title: "managed Pinecone -> 201 (US only)",
      regions: ["us"],
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: { provider: "MANAGED_PINECONE" },
      }),
    },
    {
      ...base,
      name: "requires-own-vector-store",
      title: "EU: no vector store config -> 422",
      regions: ["eu"],
      body: json({ name: "Guides", slug: "guides" }),
    },
    {
      ...base,
      name: "managed-vector-store",
      title: "EU: managed Turbopuffer -> 422",
      regions: ["eu"],
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
      }),
    },
    {
      ...base,
      name: "us-turbopuffer-region",
      title: "Turbopuffer outside the EU -> 422 on EU, 201 on US",
      body: json({
        name: "Guides",
        slug: "guides",
        vectorStoreConfig: { ...TURBOPUFFER_EU, region: "aws-us-east-1" },
      }),
    },
    {
      ...base,
      name: "openai-embedding",
      title: "OpenAI embeddings -> 422 on EU",
      regions: ["eu"],
      body: json({
        name: "Guides",
        slug: "guides",
        embeddingConfig: {
          provider: "OPENAI",
          model: "text-embedding-3-large",
          apiKey: "sk-test",
        },
        vectorStoreConfig: TURBOPUFFER_EU,
      }),
    },
    {
      ...base,
      name: "rate-limited-invalid-body",
      title: "rate limit runs before body validation",
      auth: "limited",
      body: "{}",
    },
    {
      ...base,
      name: "no-auth-invalid-body",
      title: "auth runs before body validation",
      auth: null,
      body: "{}",
    },
  ],
};
