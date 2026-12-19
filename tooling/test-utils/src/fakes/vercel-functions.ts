import { globalSlot } from "./state";

/**
 * `waitUntil` promises are collected so a test can await them (the response
 * is complete only once its background work settled), plus a runtime cache
 * that round-trips values through JSON as Vercel's does (off Vercel,
 * `getCache()` keeps live objects in memory instead).
 */
export const vercelFunctionsFake = globalSlot("vercelFunctions", () => ({
  pending: [] as Promise<unknown>[],
  waitUntilCalls: 0,
  rejected: [] as string[],
  cache: new Map<string, { value: unknown; tags: string[] }>(),
  expiredTags: [] as string[],
  reset() {
    this.pending = [];
    this.waitUntilCalls = 0;
    this.rejected = [];
    this.cache.clear();
    this.expiredTags = [];
  },
  /** Awaits every waitUntil promise, including ones scheduled meanwhile. */
  async drain() {
    while (this.pending.length > 0) {
      const batch = this.pending.splice(0);
      const results = await Promise.allSettled(batch);
      for (const result of results) {
        if (result.status === "rejected") {
          this.rejected.push(
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason),
          );
        }
      }
    }
  },
}));

const waitUntil = (promise: Promise<unknown>) => {
  vercelFunctionsFake.waitUntilCalls++;
  vercelFunctionsFake.pending.push(Promise.resolve(promise));
};

const getCache = () => ({
  get: async (key: string) => vercelFunctionsFake.cache.get(key)?.value ?? null,
  set: async (
    key: string,
    value: unknown,
    options?: { tags?: string[]; ttl?: number },
  ) => {
    vercelFunctionsFake.cache.set(key, {
      value: JSON.parse(JSON.stringify(value)) as unknown,
      tags: options?.tags ?? [],
    });
  },
  delete: async (key: string) => {
    vercelFunctionsFake.cache.delete(key);
  },
  expireTag: async (tag: string | string[]) => {
    const tags = Array.isArray(tag) ? tag : [tag];
    vercelFunctionsFake.expiredTags.push(...tags);
    for (const [key, entry] of vercelFunctionsFake.cache) {
      if (entry.tags.some((t) => tags.includes(t))) {
        vercelFunctionsFake.cache.delete(key);
      }
    }
  },
});

/** `vi.mock("@vercel/functions", vercelFunctionsMock)` */
export const vercelFunctionsMock = async (
  importOriginal: () => Promise<Record<string, unknown>>,
) => ({
  ...(await importOriginal()),
  waitUntil,
  getCache,
  attachDatabasePool: () => undefined,
});
