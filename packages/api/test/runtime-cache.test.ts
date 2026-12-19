import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";

import {
  vercelFunctionsFake,
  vercelFunctionsMock,
} from "@agentset/test-utils/fakes";

type Region = "us" | "eu";

const loadCache = async (
  region: Region = "us",
  functions: (
    importOriginal: () => Promise<Record<string, unknown>>,
  ) => object = vercelFunctionsMock,
) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  vercelFunctionsFake.reset();
  vi.doMock("@vercel/functions", functions);
  return import("../src/cache/runtime-cache");
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.doUnmock("@vercel/functions");
});

const routeSchema = z.object({ id: z.string(), slug: z.string() });
type Route = z.infer<typeof routeSchema>;

const ROW = { id: "hosting_1", slug: "docs", allowedEmails: ["a@b.c"] };

const options = (load: () => Promise<Route | null>) => ({
  key: "slug:docs",
  ttl: 3600,
  schema: routeSchema,
  tags: (route: Route) => [`hosting:${route.id}`],
  load,
});

describe("runtime cache", () => {
  it("stores what the schema keeps, tagged, and serves it after", async () => {
    const { runtimeCache } = await loadCache();
    const load = vi.fn(() => Promise.resolve(ROW));

    expect(await runtimeCache.getOrSet(options(load))).toEqual(ROW);
    expect(await runtimeCache.getOrSet(options(load))).toEqual({
      id: "hosting_1",
      slug: "docs",
    });

    expect(load).toHaveBeenCalledTimes(1);
    expect(vercelFunctionsFake.cache.get("slug:docs")).toEqual({
      value: { id: "hosting_1", slug: "docs" },
      tags: ["hosting:hosting_1"],
    });
  });

  it("doesn't cache misses", async () => {
    const { runtimeCache } = await loadCache();
    const load = vi.fn(() => Promise.resolve(null));

    expect(await runtimeCache.getOrSet(options(load))).toBeNull();
    expect(await runtimeCache.getOrSet(options(load))).toBeNull();

    expect(load).toHaveBeenCalledTimes(2);
    expect(vercelFunctionsFake.cache.size).toBe(0);
  });

  it("stores in the background when given waitUntil", async () => {
    const { runtimeCache } = await loadCache();
    const pending: Promise<unknown>[] = [];

    await runtimeCache.getOrSet({
      ...options(() => Promise.resolve(ROW)),
      waitUntil: (promise) => pending.push(promise),
    });

    expect(pending).toHaveLength(1);
    await Promise.all(pending);
    expect(vercelFunctionsFake.cache.has("slug:docs")).toBe(true);
  });

  it("reloads an entry the schema rejects", async () => {
    const { runtimeCache } = await loadCache();
    vercelFunctionsFake.cache.set("slug:docs", {
      value: { id: 1 },
      tags: [],
    });
    const load = vi.fn(() => Promise.resolve(ROW));

    await runtimeCache.getOrSet(options(load));

    expect(load).toHaveBeenCalledTimes(1);
  });

  it("expires hosting entries by tag (K6, K7, K10)", async () => {
    const { runtimeCache, expireHostingCache } = await loadCache();
    await runtimeCache.getOrSet(options(() => Promise.resolve(ROW)));
    await runtimeCache.getOrSet({
      ...options(() => Promise.resolve({ id: "hosting_2", slug: "other" })),
      key: "domain:other.example.com",
    });

    await expireHostingCache("hosting_1");

    expect(vercelFunctionsFake.expiredTags).toEqual(["hosting:hosting_1"]);
    expect([...vercelFunctionsFake.cache.keys()]).toEqual([
      "domain:other.example.com",
    ]);
  });

  it.each<[Region, unknown]>([
    ["us", new TypeError("cache down: slug:docs")],
    ["eu", { error: { name: "TypeError" }, context: { operation: "read" } }],
  ])(
    "falls back to the loader on errors (%s logging)",
    async (region, logged) => {
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const error = new TypeError("cache down: slug:docs");
      const { runtimeCache, expireHostingCache } = await loadCache(
        region,
        () => ({
          getCache: () => ({
            get: () => Promise.reject(error),
            set: () => Promise.reject(error),
            expireTag: () => Promise.reject(error),
          }),
        }),
      );

      expect(
        await runtimeCache.getOrSet(options(() => Promise.resolve(ROW))),
      ).toEqual(ROW);
      await expect(expireHostingCache("hosting_1")).resolves.toBeUndefined();

      // read, write, expire
      expect(consoleError).toHaveBeenCalledTimes(3);
      expect(consoleError.mock.calls[0]).toEqual([
        "Runtime cache error",
        logged,
      ]);
    },
  );
});
