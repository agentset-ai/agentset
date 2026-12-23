import { z } from "zod/v4";

import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

import { cacheKeys, cacheTags, redisCache } from "./cache/redis-cache";

export const API_KEY_CACHE_TTL = 300;

const apiKeyInfoSchema = z.object({
  scope: z.string(),
  organizationId: z.string(),
  organization: z.object({
    name: z.string(),
    plan: z.string(),
    apiRatelimit: z.number(),
    searchLimit: z.number(),
    searchUsage: z.number(),
    totalPages: z.number(),
    pagesLimit: z.number(),
  }),
});

export type ApiKeyInfo = z.infer<typeof apiKeyInfoSchema>;

const loadApiKeyInfo = async (apiKey: string): Promise<ApiKeyInfo | null> => {
  const info = await drizzleDb.query.organizationApiKey.findFirst({
    where: whereOf({ key: apiKey }),
    columns: { scope: true, organizationId: true },
    with: {
      organization: {
        columns: {
          name: true,
          plan: true,
          apiRatelimit: true,
          searchLimit: true,
          searchUsage: true,
          totalPages: true,
          pagesLimit: true,
        },
      },
    },
  });
  // a column selected here but missing from the schema would be dropped on
  // cache hits
  const _exact: Equal<NonNullable<typeof info>, ApiKeyInfo> = true;
  // an unknown key is null: the cache doesn't store it (K1)
  return info ?? null;
};

/** K1: unknown keys aren't cached; tagged with the org for K5. */
export const getApiKeyInfo = (apiKey: string) =>
  redisCache.getOrSet<ApiKeyInfo>({
    key: cacheKeys.apiKey(apiKey),
    ttl: API_KEY_CACHE_TTL,
    schema: apiKeyInfoSchema,
    tags: (info) => [cacheTags.organization(info.organizationId)],
    load: () => loadApiKeyInfo(apiKey),
  });

/**
 * K4: deleted keys fail auth from the next request on. Await it before the
 * delete and stop on `false`: nothing changed yet, so the caller can retry.
 * The tombstones last as long as an entry, so a request that read a key
 * before its delete can't cache it again.
 */
export const expireApiKeys = (apiKeys: string[]) =>
  redisCache.invalidate({
    keys: apiKeys.map(cacheKeys.apiKey),
    tombstoneTtl: API_KEY_CACHE_TTL,
  });

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false;
