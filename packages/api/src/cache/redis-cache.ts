import { createHash } from "node:crypto";
import type { z } from "zod/v4";

import { logError } from "@agentset/utils";

import { redis } from "../redis";

/**
 * Redis (Upstash) cache for what requests look up on every call: an API
 * key's organization and the namespace (decision X-6), and the hosting a
 * custom domain or `/a/<slug>` serves. Replaces Next's data cache
 * (`next/cache`) and, for hostings, the Vercel Runtime Cache, whose
 * in-memory fallback off Vercel no invalidation reaches.
 *
 * - Values are stored as JSON and parsed with a zod schema on read: Dates
 *   come back as Dates (B-4). An entry in another shape (an older
 *   deployment's) is a miss that isn't stored over: it expires on its TTL.
 * - `null` is never cached, so a key or namespace created after a miss works
 *   at once.
 * - A tag is a Redis set `tag:<tag>` of the keys written with it.
 *   `invalidate` replaces those keys, and any key it is given, with a short
 *   tombstone. Writes are `SET NX`, so a request that read the database
 *   before the change can't put its stale copy back meanwhile.
 * - Redis errors never fail a request: reads and writes fall back to the
 *   loader (fail-open) and are logged with `logError` (EU: type and status
 *   only). An invalidation that fails is logged and reported as `false`.
 * - Batches are pipelines, not MULTI/EXEC: the tag lookup in `invalidate`
 *   runs before its writes anyway, so a transaction protects nothing more,
 *   and serverless-redis-http (CI, e2e) runs MULTI on a shared connection,
 *   which breaks concurrent requests.
 */

/** Subset of the Upstash client the cache uses (a fake in unit tests). */
export interface CacheRedis {
  get(key: string): Promise<unknown>;
  pipeline(): CacheRedisCommands;
}

export interface CacheRedisCommands {
  set(
    key: string,
    value: unknown,
    options: { ex: number } | { ex: number; nx: true },
  ): CacheRedisCommands;
  sadd(key: string, member: string): CacheRedisCommands;
  smembers(key: string): CacheRedisCommands;
  expire(key: string, seconds: number): CacheRedisCommands;
  del(...keys: string[]): CacheRedisCommands;
  exec(): Promise<unknown[]>;
}

/** Stored in place of an invalidated entry; reads treat it as a miss. */
export const TOMBSTONE = "agentset:cache:tombstone";
/** Longer than a database read takes, short enough to cost little. */
export const TOMBSTONE_TTL = 10;
/** Tag sets outlive every entry they list (entries are capped at this TTL). */
export const TAG_TTL = 3600;

export const tagKey = (tag: string) => `tag:${tag}`;

export const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

/** Cache keys and tags; raw API keys only ever appear hashed. */
export const cacheKeys = {
  apiKey: (apiKey: string) => `apiKey:${sha256(apiKey)}`,
  namespace: (namespaceId: string, organizationId: string) =>
    `ns:${namespaceId}:${organizationId}`,
  /** A normalized custom domain or a hosting slug. */
  hostingRoute: (mode: "domain" | "slug", value: string) =>
    `hosting:${mode}:${value}`,
};

export const cacheTags = {
  organization: (organizationId: string) => `org:${organizationId}`,
  namespace: (namespaceId: string) => `ns:${namespaceId}`,
  hosting: (hostingId: string) => `hosting:${hostingId}`,
};

export interface GetOrSetOptions<T> {
  key: string;
  /** Seconds, at most TAG_TTL. */
  ttl: number;
  /** Validates a cached value and revives what JSON flattened (Dates). */
  schema: z.ZodType<T>;
  /** Tags of a loaded value. */
  tags?: (value: T) => string[];
  load: () => Promise<T | null>;
}

export const createRedisCache = (client: CacheRedis) => {
  const fail = (operation: string, error: unknown) =>
    logError("Redis cache error", error, { operation });

  return {
    async getOrSet<T>({
      key,
      ttl,
      schema,
      tags,
      load,
    }: GetOrSetOptions<T>): Promise<T | null> {
      let cached: unknown;
      try {
        cached = await client.get(key);
      } catch (error) {
        fail("read", error);
        return load();
      }

      if (cached === TOMBSTONE) return load();
      if (cached !== null && cached !== undefined) {
        const parsed = schema.safeParse(cached);
        if (parsed.success) return parsed.data;
        // another shape (an older deployment's): not stored over, or a
        // tombstone written meanwhile would be lost; it expires on its TTL
        return load();
      }

      const value = await load();
      if (value === null) return null;

      const seconds = Math.min(ttl, TAG_TTL);
      try {
        const batch = client.pipeline();
        for (const tag of tags?.(value) ?? []) {
          batch.sadd(tagKey(tag), key).expire(tagKey(tag), TAG_TTL);
        }
        // a tombstone or a concurrent request's write wins
        batch.set(key, value, { ex: seconds, nx: true });
        await batch.exec();
      } catch (error) {
        fail("write", error);
      }
      return value;
    },

    /**
     * Expires `keys` and every key written with one of `tags`. Await it
     * before answering: the next request must not see the old entry.
     * `tombstoneTtl` (seconds, at most TAG_TTL) keeps the tombstones longer:
     * pass the entry TTL for what never comes back (a deleted API key), so a
     * request that read it before the delete can't store it, however late
     * its write lands.
     */
    async invalidate({
      keys = [],
      tags = [],
      tombstoneTtl = TOMBSTONE_TTL,
    }: {
      keys?: string[];
      tags?: string[];
      tombstoneTtl?: number;
    }): Promise<boolean> {
      try {
        const expired = new Set(keys);
        if (tags.length > 0) {
          const lookup = client.pipeline();
          for (const tag of tags) lookup.smembers(tagKey(tag));
          for (const members of await lookup.exec()) {
            for (const member of members as string[]) expired.add(member);
          }
        }
        if (expired.size === 0 && tags.length === 0) return true;

        const batch = client.pipeline();
        for (const key of expired) {
          batch.set(key, TOMBSTONE, {
            ex: Math.min(tombstoneTtl, TAG_TTL),
          });
        }
        if (tags.length > 0) batch.del(...tags.map(tagKey));
        await batch.exec();
        return true;
      } catch (error) {
        fail("invalidate", error);
        return false;
      }
    },
  };
};

export type RedisCache = ReturnType<typeof createRedisCache>;

export const redisCache = createRedisCache(redis);
