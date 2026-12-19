import type { z } from "zod/v4";
import { getCache } from "@vercel/functions";

import { logError } from "@agentset/utils";

/**
 * Vercel Runtime Cache for hosting routing (decision X-6): the proxy maps a
 * custom domain or `/a/<slug>` to a hosting on every request.
 *
 * - On Vercel, `getCache()` stores JSON per region; `expireTag` hard-expires
 *   (no stale-while-revalidate), so the next request reads the database.
 * - Off Vercel (local dev, e2e, `next start`) it falls back to an in-memory
 *   cache per module instance that keeps live objects, and `expireTag` only
 *   reaches entries of the same instance (the proxy and route handlers may
 *   not share one). Values are parsed with a schema on every read so both
 *   behave the same. Unit tests mock `@vercel/functions`; the shared fake is
 *   `vercelFunctionsFake` in @agentset/test-utils/fakes.
 * - Misses are not cached. Cache errors fall back to the loader and are
 *   logged (EU: type and status only).
 *
 * Only imports that are safe in the proxy bundle belong here.
 */

export const HOSTING_CACHE_TTL = 3600;

export const hostingCacheTag = (hostingId: string) => `hosting:${hostingId}`;

const fail = (operation: string, error: unknown) =>
  logError("Runtime cache error", error, { operation });

export interface RuntimeGetOrSetOptions<T> {
  key: string;
  ttl: number;
  /** Parses a cached value; also shapes what is stored. */
  schema: z.ZodType<T>;
  tags: (value: T) => string[];
  load: () => Promise<T | null>;
  /** Stores in the background (e.g. the proxy's `event.waitUntil`). */
  waitUntil?: (promise: Promise<unknown>) => void;
}

export const runtimeCache = {
  async getOrSet<T>({
    key,
    ttl,
    schema,
    tags,
    load,
    waitUntil,
  }: RuntimeGetOrSetOptions<T>): Promise<T | null> {
    const cache = getCache();
    try {
      const cached = await cache.get(key);
      if (cached !== null && cached !== undefined) {
        const parsed = schema.safeParse(cached);
        if (parsed.success) return parsed.data;
      }
    } catch (error) {
      fail("read", error);
    }

    const value = await load();
    if (value === null) return null;

    const stored = schema.safeParse(value);
    if (stored.success) {
      const write = cache
        .set(key, stored.data, { ttl, tags: tags(value) })
        .catch((error: unknown) => fail("write", error));
      if (waitUntil) waitUntil(write);
      else await write;
    }
    return value;
  },

  /** Expires every entry written with `tag`; await it before answering. */
  async expireTag(tag: string) {
    try {
      await getCache().expireTag(tag);
    } catch (error) {
      fail("expire", error);
    }
  },
};

/** K6, K7, K10: hosting updated or deleted, domain added or removed. */
export const expireHostingCache = (hostingId: string) =>
  runtimeCache.expireTag(hostingCacheTag(hostingId));
