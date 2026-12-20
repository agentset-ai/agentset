import { z } from "zod/v4";

import type { Hosting } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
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
 * What `resolveHosting` returns: on US the cached entry also holds the
 * access lists (the shape Next deployments read), on EU routing fields
 * only. Never an access decision's input: see `resolveHosting`.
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

/** The database lookup behind `resolveHosting`: no normalization, no cache. */
const findHosting = async ({
  mode,
  value,
}: HostingLookup): Promise<ResolvedHosting | null> => {
  try {
    const row = await drizzleDb.query.hosting.findFirst({
      where: whereOf(
        mode === "domain" ? { domain: { slug: value } } : { slug: value },
      ),
      columns: {
        id: true,
        slug: true,
        protected: true,
        // false leaves the column out (the others are listed)
        allowedEmailDomains: !isEuRegion,
        allowedEmails: !isEuRegion,
        namespaceId: true,
      },
    });
    if (!row) return null;
    // the access lists are selected on US only (typed as never selected)
    const { allowedEmailDomains, allowedEmails, ...route } = row as typeof row &
      Partial<Pick<Hosting, "allowedEmailDomains" | "allowedEmails">>;
    // exactly the cached fields: on EU, never the access lists; a NULL
    // text[] reads as [] (as Prisma reads it)
    return cachedHostingSchema.parse(
      isEuRegion
        ? route
        : {
            ...route,
            allowedEmailDomains: allowedEmailDomains ?? [],
            allowedEmails: allowedEmails ?? [],
          },
    );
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
 *
 * @deprecated Routing only, and no runtime caller since the Next proxy was
 * deleted (L3-11): the cache tests use it to check the route keys that
 * `expireHostingCache` still tombstones for rollbacks to Next deployments.
 * Never decide access from it (its entries can be an hour old): hosting
 * pages and APIs read `findHostingPage` / the database. Delete it with the
 * route tombstones.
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
