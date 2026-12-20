import { z } from "zod/v4";

import type { Namespace } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
import { NamespaceStatus } from "@agentset/db/enums";

import { cacheKeys, cacheTags, redisCache } from "../../cache/redis-cache";

export const NAMESPACE_CACHE_TTL = 300;

type DateFields<T> = {
  [K in keyof T]-?: T[K] extends Date | null ? K : never;
}[keyof T];

/**
 * Checks what authorizes the request and revives the Dates (B-4); the other
 * columns pass through as stored. Adding a DateTime column to Namespace
 * fails to compile until it is revived here.
 */
const namespaceSchema = z.looseObject({
  id: z.string(),
  organizationId: z.string(),
  status: z.literal(NamespaceStatus.ACTIVE),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
} satisfies Record<DateFields<Namespace>, z.ZodType> &
  Record<string, z.ZodType>) as unknown as z.ZodType<Namespace>;

/**
 * K2: the active namespace of an API key's organization; not cached when
 * missing. Session callers read the database instead.
 */
export const getCachedNamespace = ({
  namespaceId,
  organizationId,
}: {
  namespaceId: string;
  organizationId: string;
}) =>
  redisCache.getOrSet<Namespace>({
    key: cacheKeys.namespace(namespaceId, organizationId),
    ttl: NAMESPACE_CACHE_TTL,
    schema: namespaceSchema,
    tags: () => [
      cacheTags.organization(organizationId),
      cacheTags.namespace(namespaceId),
    ],
    // null when missing: the cache stores nothing then
    load: async () =>
      (await drizzleDb.query.namespace.findFirst({
        where: whereOf({
          id: namespaceId,
          status: NamespaceStatus.ACTIVE,
          organizationId,
        }),
      })) ?? null,
  });

/** K9: namespace updated or deleted. Await it before answering. */
export const expireNamespaceCache = ({
  namespaceId,
  organizationId,
}: {
  namespaceId: string;
  organizationId: string;
}) =>
  redisCache.invalidate({
    keys: [cacheKeys.namespace(namespaceId, organizationId)],
    tags: [cacheTags.namespace(namespaceId)],
  });
