import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";

import { createFakeRedis } from "@agentset/test-utils/fakes";

type Region = "us" | "eu";

const loadCache = async (region: Region = "us") => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  let clock = 1_000;
  const redis = createFakeRedis({ now: () => clock });
  vi.doMock("../src/redis", () => ({ redis }));
  const module = await import("../src/cache/redis-cache");
  return {
    ...module,
    cache: module.redisCache,
    redis,
    tick: (seconds: number) => {
      clock += seconds;
    },
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.doUnmock("../src/redis");
});

const itemSchema = z.object({
  id: z.string(),
  createdAt: z.coerce.date(),
});
type Item = z.infer<typeof itemSchema>;

const ITEM: Item = {
  id: "item_1",
  createdAt: new Date("2025-01-01T00:00:00Z"),
};

const options = (load: () => Promise<Item | null>, tags = ["org:org_1"]) => ({
  key: "item:item_1",
  ttl: 300,
  schema: itemSchema,
  tags: () => tags,
  load,
});

describe("redis cache", () => {
  it("loads once, then serves the stored value with Dates revived (B-4)", async () => {
    const { cache, redis } = await loadCache();
    const load = vi.fn(() => Promise.resolve(ITEM));

    const first = await cache.getOrSet(options(load));
    const second = await cache.getOrSet(options(load));

    expect(load).toHaveBeenCalledTimes(1);
    expect(first).toEqual(ITEM);
    expect(second).toEqual(ITEM);
    expect(second?.createdAt).toBeInstanceOf(Date);
    // stored as JSON, so the date was a string until the schema revived it
    expect(redis.raw("item:item_1")).toBe(
      '{"id":"item_1","createdAt":"2025-01-01T00:00:00.000Z"}',
    );
  });

  it("doesn't cache null", async () => {
    const { cache, redis } = await loadCache();
    const load = vi.fn(() => Promise.resolve(null));

    expect(await cache.getOrSet(options(load))).toBeNull();
    expect(await cache.getOrSet(options(load))).toBeNull();

    expect(load).toHaveBeenCalledTimes(2);
    expect(redis.keys()).toEqual([]);
  });

  it("expires entries after their TTL and caps it at the tag TTL", async () => {
    const { cache, redis, tick, TAG_TTL } = await loadCache();
    const load = vi.fn(() => Promise.resolve(ITEM));

    await cache.getOrSet(options(load));
    expect(redis.ttl("item:item_1")).toBe(300);
    expect(redis.ttl("tag:org:org_1")).toBe(TAG_TTL);
    tick(300);
    await cache.getOrSet(options(load));
    expect(load).toHaveBeenCalledTimes(2);

    await cache.getOrSet({ ...options(load), key: "item:long", ttl: 86_400 });
    expect(redis.ttl("item:long")).toBe(TAG_TTL);
  });

  it("reloads an entry in another shape and leaves it to expire", async () => {
    const { cache, redis, tick } = await loadCache();
    await redis.multi().set("item:item_1", { id: 1 }, { ex: 300 }).exec();
    const load = vi.fn(() => Promise.resolve(ITEM));

    expect(await cache.getOrSet(options(load))).toEqual(ITEM);
    expect(await cache.getOrSet(options(load))).toEqual(ITEM);
    expect(load).toHaveBeenCalledTimes(2);
    expect(redis.raw("item:item_1")).toBe('{"id":1}');

    tick(300);
    await cache.getOrSet(options(load));
    await cache.getOrSet(options(load));
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("lists keys under their tags", async () => {
    const { cache, redis } = await loadCache();

    await cache.getOrSet(
      options(() => Promise.resolve(ITEM), ["org:org_1", "ns:ns_1"]),
    );

    expect(redis.raw("tag:org:org_1")).toEqual(["item:item_1"]);
    expect(redis.raw("tag:ns:ns_1")).toEqual(["item:item_1"]);
  });

  describe("invalidate", () => {
    it("expires keys by tag and by key, and drops the tag sets", async () => {
      const { cache, redis } = await loadCache();
      const load = vi.fn(() => Promise.resolve(ITEM));
      await cache.getOrSet(options(load, ["org:org_1"]));
      await cache.getOrSet({
        ...options(load, ["org:org_2"]),
        key: "item:other",
      });
      await cache.getOrSet({ ...options(load, []), key: "item:untagged" });

      expect(
        await cache.invalidate({
          keys: ["item:untagged"],
          tags: ["org:org_1"],
        }),
      ).toBe(true);

      expect(redis.keys().sort()).toEqual([
        "item:item_1",
        "item:other",
        "item:untagged",
        "tag:org:org_2",
      ]);
      await cache.getOrSet(options(load));
      await cache.getOrSet({ ...options(load, []), key: "item:untagged" });
      await cache.getOrSet({
        ...options(load, ["org:org_2"]),
        key: "item:other",
      });
      // item_1 and untagged reloaded, other still cached
      expect(load).toHaveBeenCalledTimes(5);
    });

    it("keeps a request that read before the change from storing its stale copy", async () => {
      const { cache, redis, tick, TOMBSTONE_TTL } = await loadCache();
      const stale: Item = { id: "item_1", createdAt: new Date(0) };
      const load = vi.fn(async () => {
        // the row changes and is invalidated while this request reads it
        await cache.invalidate({ keys: ["item:item_1"] });
        return stale;
      });

      expect(await cache.getOrSet(options(load))).toEqual(stale);

      expect(redis.raw("item:item_1")).toBe("agentset:cache:tombstone");
      const fresh = vi.fn(() => Promise.resolve(ITEM));
      await cache.getOrSet(options(fresh));
      expect(fresh).toHaveBeenCalledTimes(1);
      // reads go to the database until the tombstone expires
      await cache.getOrSet(options(fresh));
      expect(fresh).toHaveBeenCalledTimes(2);
      tick(TOMBSTONE_TTL);
      await cache.getOrSet(options(fresh));
      await cache.getOrSet(options(fresh));
      expect(fresh).toHaveBeenCalledTimes(3);
    });

    it("keeps the tombstone over an entry in another shape", async () => {
      const { cache, redis } = await loadCache();
      await redis.multi().set("item:item_1", { id: 1 }, { ex: 300 }).exec();
      const stale: Item = { id: "item_1", createdAt: new Date(0) };
      const load = vi.fn(async () => {
        expect(await cache.invalidate({ keys: ["item:item_1"] })).toBe(true);
        return stale;
      });

      expect(await cache.getOrSet(options(load))).toEqual(stale);

      expect(redis.raw("item:item_1")).toBe("agentset:cache:tombstone");
    });

    it("keeps tombstones for tombstoneTtl, capped at the tag TTL", async () => {
      const { cache, redis, tick, TAG_TTL } = await loadCache();
      const stale: Item = { id: "item_1", createdAt: new Date(0) };

      await cache.invalidate({ keys: ["item:item_1"], tombstoneTtl: 300 });
      expect(redis.ttl("item:item_1")).toBe(300);
      tick(299);
      // a request that read before the change, writing late
      await cache.getOrSet(options(() => Promise.resolve(stale)));
      expect(redis.raw("item:item_1")).toBe("agentset:cache:tombstone");

      await cache.invalidate({ keys: ["item:long"], tombstoneTtl: 86_400 });
      expect(redis.ttl("item:long")).toBe(TAG_TTL);
    });

    it("is a no-op without keys or tags", async () => {
      const { cache, redis } = await loadCache();

      expect(await cache.invalidate({})).toBe(true);
      expect(redis.commands).toEqual([]);
    });
  });

  describe("on Redis errors", () => {
    const failing = async (region: Region) => {
      const loaded = await loadCache(region);
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      return { ...loaded, consoleError, error: redisError() };
    };

    const redisError = () =>
      Object.assign(new Error("ERR command failed: GET apiKey:secret"), {
        name: "UpstashError",
      });

    it("falls back to the loader on a failed read", async () => {
      const { cache, redis, consoleError, error } = await failing("us");
      redis.failWith(error);
      const load = vi.fn(() => Promise.resolve(ITEM));

      expect(await cache.getOrSet(options(load))).toEqual(ITEM);

      expect(load).toHaveBeenCalledTimes(1);
      // no write attempted after a failed read
      expect(redis.commands.map(([command]) => command)).toEqual(["get"]);
      expect(consoleError).toHaveBeenCalledWith("Redis cache error", error);
    });

    it("returns the loaded value when the write fails", async () => {
      const { cache, redis, consoleError, error } = await failing("us");
      const load = vi.fn(() => {
        redis.failWith(error);
        return Promise.resolve(ITEM);
      });

      expect(await cache.getOrSet(options(load))).toEqual(ITEM);
      expect(consoleError).toHaveBeenCalledTimes(1);
    });

    it("reports a failed invalidation", async () => {
      const { cache, redis, error } = await failing("us");
      redis.failWith(error);

      expect(await cache.invalidate({ tags: ["org:org_1"] })).toBe(false);
    });

    it("logs only the error type on eu", async () => {
      const { cache, redis, consoleError, error } = await failing("eu");
      redis.failWith(error);

      await cache.getOrSet(options(() => Promise.resolve(ITEM)));
      await cache.invalidate({ keys: ["item:item_1"] });

      expect(consoleError.mock.calls).toEqual([
        [
          "Redis cache error",
          { error: { name: "UpstashError" }, context: { operation: "read" } },
        ],
        [
          "Redis cache error",
          {
            error: { name: "UpstashError" },
            context: { operation: "invalidate" },
          },
        ],
      ]);
      expect(JSON.stringify(consoleError.mock.calls)).not.toContain("apiKey");
    });
  });
});

describe("cache keys", () => {
  it("hashes API keys", async () => {
    const { cacheKeys, sha256 } = await loadCache();

    expect(cacheKeys.apiKey("agentset_secretkey")).toBe(
      `apiKey:${sha256("agentset_secretkey")}`,
    );
    expect(cacheKeys.apiKey("agentset_secretkey")).not.toContain("secretkey");
    expect(sha256("agentset_secretkey")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keys namespaces by id and organization", async () => {
    const { cacheKeys, cacheTags } = await loadCache();

    expect(cacheKeys.namespace("ns_1", "org_1")).toBe("ns:ns_1:org_1");
    expect(cacheTags.namespace("ns_1")).toBe("ns:ns_1");
    expect(cacheTags.organization("org_1")).toBe("org:org_1");
  });
});
