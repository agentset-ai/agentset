import { cacheKeys, cacheTags, redisCache } from "../../cache/redis-cache";

/**
 * K5: the organization's API keys and namespaces reload on the next request
 * (plan or limits changed). Pass the organization's API keys when they stop
 * working (deletion): their entries are expired by key as well. Await it
 * before answering.
 */
export const expireOrganizationCache = (
  organizationId: string,
  { apiKeys = [] }: { apiKeys?: string[] } = {},
) =>
  redisCache.invalidate({
    keys: apiKeys.map(cacheKeys.apiKey),
    tags: [cacheTags.organization(organizationId)],
  });
