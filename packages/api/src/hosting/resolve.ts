import { z } from "zod/v4";

import { db } from "@agentset/db/client";
import { isEuRegion, logError } from "@agentset/utils";

import { cacheKeys, cacheTags, redisCache } from "../cache/redis-cache";
import { HOSTING_CACHE_TTL } from "./cache";
import { normalizeHost } from "./normalize-host";

// what the cache holds
const hostingRouteSchema = z.object({
  id: z.string(),
  slug: z.string().nullable(),
  protected: z.boolean(),
  namespaceId: z.string(),
});

const hostingWithAccessListsSchema = hostingRouteSchema.extend({
  allowedEmailDomains: z.array(z.string()),
  allowedEmails: z.array(z.string()),
});

/** The fields a request is routed by. */
export interface HostingRoute {
  id: string;
  slug: string | null;
  protected: boolean;
  namespaceId: string;
}

export interface HostingWithAccessLists extends HostingRoute {
  allowedEmailDomains: string[];
  allowedEmails: string[];
}

/**
 * What `resolveHosting` returns. On US it carries the access lists, so the
 * access check needs no query; on EU the lookup (and the cache) hold routing
 * fields only, and `canAccessHosting` reads the lists from the database.
 */
export type ResolvedHosting = HostingRoute | HostingWithAccessLists;

const cachedHostingSchema: z.ZodType<ResolvedHosting> = isEuRegion
  ? hostingRouteSchema
  : hostingWithAccessListsSchema;

/** A custom domain (the request host) or a `/a/<slug>` path. */
export interface HostingLookup {
  mode: "domain" | "slug";
  value: string;
}

/**
 * The database lookup behind `resolveHosting`: no normalization, no cache.
 * Exported only for the /api/middleware/hosting compat route; unexport it
 * when that route is deleted.
 */
export const findHosting = async ({
  mode,
  value,
}: HostingLookup): Promise<ResolvedHosting | null> => {
  try {
    const row = await db.hosting.findFirst({
      where: mode === "domain" ? { domain: { slug: value } } : { slug: value },
      select: {
        id: true,
        slug: true,
        protected: true,
        allowedEmailDomains: !isEuRegion,
        allowedEmails: !isEuRegion,
        namespaceId: true,
      },
    });
    // exactly the cached fields: on EU, never the access lists
    return row && cachedHostingSchema.parse(row);
  } catch (error) {
    // a lookup that fails routes like an unknown hosting
    logError("Failed to resolve the hosting", error, { mode });
    return null;
  }
};

/**
 * F1: the hosting served for a custom domain or slug, through the Redis
 * cache (key `hosting:domain:<host>` / `hosting:slug:<slug>`, tag
 * `hosting:<id>`, TTL 3600; misses aren't cached; `expireHostingCache`
 * tombstones a changed hosting's routes). An empty host or slug (no Host
 * header, a bare `/a/`) matches no hosting.
 */
export const resolveHosting = (
  lookup: HostingLookup,
): Promise<ResolvedHosting | null> => {
  const value =
    lookup.mode === "domain" ? normalizeHost(lookup.value) : lookup.value;
  if (!value) return Promise.resolve(null);

  return redisCache.getOrSet<ResolvedHosting>({
    key: cacheKeys.hostingRoute(lookup.mode, value),
    ttl: HOSTING_CACHE_TTL,
    schema: cachedHostingSchema,
    tags: (hosting) => [cacheTags.hosting(hosting.id)],
    load: () => findHosting({ mode: lookup.mode, value }),
  });
};
