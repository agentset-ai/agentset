import { getCache } from "@vercel/functions";

import { logError } from "@agentset/utils";

import { cacheKeys, cacheTags, redisCache } from "../cache/redis-cache";
import { normalizeHost } from "./normalize-host";

/**
 * Hosting routes (F1): `resolveHosting` caches the hosting a custom domain
 * or `/a/<slug>` serves in Redis for an hour, tagged with the hosting. X-6
 * named the Vercel Runtime Cache; Redis is shared by every instance and
 * region deployment, where the Runtime Cache's in-memory fallback (off
 * Vercel) is per instance. Pages still re-check access against the
 * database before they render protected content.
 */

export const HOSTING_CACHE_TTL = 3600;

/** Routes a change is known to touch, besides those the tag lists. */
export interface HostingRoutes {
  slugs?: (string | null | undefined)[];
  domains?: (string | null | undefined)[];
}

const routeKeys = ({ slugs = [], domains = [] }: HostingRoutes) => [
  ...slugs.flatMap((slug) =>
    slug ? [cacheKeys.hostingRoute("slug", slug)] : [],
  ),
  ...domains.flatMap((domain) => {
    const host = domain ? normalizeHost(domain) : "";
    return host ? [cacheKeys.hostingRoute("domain", host)] : [];
  }),
];

/**
 * Deployments before the Redis cache routed from the Vercel Runtime Cache
 * under the same tag; expiring it there too keeps an Instant Rollback to one
 * of them from serving routes changed since.
 */
const expireRuntimeCache = async (tag: string) => {
  try {
    await getCache().expireTag(tag);
  } catch (error) {
    logError("Runtime cache error", error, { operation: "expire" });
  }
};

/**
 * K6, K7, K10: a hosting was updated or deleted, or a domain added or
 * removed. Replaces every cached route of the hosting, and the `routes`
 * given, with a tombstone, so the next request reads the database and a
 * request that read it before the change can't store its copy back. Pass the
 * slugs and domains the change touched: a route the tag doesn't list yet (its
 * write still in flight) is covered that way too. Await it before answering.
 */
export const expireHostingCache = async (
  hostingId: string,
  routes: HostingRoutes = {},
) => {
  const tag = cacheTags.hosting(hostingId);
  await Promise.all([
    redisCache.invalidate({ keys: routeKeys(routes), tags: [tag] }),
    expireRuntimeCache(tag),
  ]);
};
