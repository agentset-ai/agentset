import { API_KEY_CACHE_TTL } from "../../api-key";
import { cacheKeys, cacheTags, redisCache } from "../../cache/redis-cache";

/**
 * K5: the organization's API keys and namespaces reload on the next request
 * (plan or limits changed). Pass the organization's API keys when they stop
 * working (deletion): their entries are expired by key as well, with
 * tombstones as long as an entry (see `expireApiKeys`). Await it before
 * answering; `false` means Redis didn't take it.
 */
export const expireOrganizationCache = (
  organizationId: string,
  { apiKeys = [] }: { apiKeys?: string[] } = {},
) =>
  redisCache.invalidate({
    keys: apiKeys.map(cacheKeys.apiKey),
    tags: [cacheTags.organization(organizationId)],
    tombstoneTtl: apiKeys.length > 0 ? API_KEY_CACHE_TTL : undefined,
  });
