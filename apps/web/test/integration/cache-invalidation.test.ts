/**
 * The Redis cache (API key info, namespaces) and the runtime cache (hosting
 * routes) against real Postgres and Redis behind serverless-redis-http:
 * every change that has to reach the next API request does (K4, K5, K9,
 * K10), and the cache really serves stale rows otherwise.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod/v4";

import { createSeeder, getTestPool } from "@agentset/test-utils";
import { vercelFunctionsFake } from "@agentset/test-utils/fakes";
import { getRedisJson, redisCommand } from "@agentset/test-utils/redis";

import type { LegacyApp } from "../harness/legacy";
import { loadLegacyApp, readJson, resetState } from "../harness/legacy";

const loadModules = async () => {
  const { createCallerFactory } = await import("@/server/api/trpc");
  const { apiKeysRouter } = await import("@/server/api/routers/api-keys");
  const { domainsRouter } = await import("@/server/api/routers/domains");
  const { updateOrganizationPlan } =
    await import("@/app/api/(internal-api)/stripe/webhook/utils");
  const { deleteOrganization } =
    await import("@agentset/api/services/organizations/delete");
  const { redisCache, TOMBSTONE } =
    await import("@agentset/api/cache/redis-cache");
  const { runtimeCache } = await import("@agentset/api/cache/runtime-cache");
  const { PLANS } = await import("@agentset/stripe/plans");
  const { db } = await import("@agentset/db/client");
  return {
    apiKeys: createCallerFactory(apiKeysRouter),
    domains: createCallerFactory(domainsRouter),
    updateOrganizationPlan,
    deleteOrganization,
    redisCache,
    TOMBSTONE,
    runtimeCache,
    PLANS,
    db,
  };
};

const KEYS = {
  us: ["agentset_cacheuskeyone", "agentset_cacheuskeytwo"],
  eu: ["agentset_eu_cacheeukeyone", "agentset_eu_cacheeukeytwo"],
} as const;

const sql = (text: string, values: unknown[] = []) =>
  getTestPool().query(text, values);

for (const region of ["us", "eu"] as const) {
  describe(`cache invalidation (${region})`, () => {
    let app: LegacyApp<Awaited<ReturnType<typeof loadModules>>>;
    const [key, otherKey] = KEYS[region];

    const get = (path: string, apiKey: string = key) =>
      app.fetch({
        method: "GET",
        path,
        headers: { authorization: `Bearer ${apiKey}` },
      });

    const callerFor = <T extends "apiKeys" | "domains">(router: T) =>
      app.modules[router]({
        db: app.modules.db,
        headers: new Headers(),
        session: {
          user: { id: "cacheadmin" },
          session: { id: "session-cacheadmin" },
        } as never,
      }) as ReturnType<Awaited<ReturnType<typeof loadModules>>[T]>;

    beforeAll(async () => {
      app = await loadLegacyApp(region, loadModules);
    });
    afterAll(() => app.dispose());

    beforeEach(async () => {
      await resetState();
      const seed = createSeeder();
      await seed.organization({ id: "cacheorg", slug: "cache-org" });
      await seed.user({ id: "cacheadmin", email: "admin@example.test" });
      await seed.member({
        organizationId: "cacheorg",
        userId: "cacheadmin",
        role: "owner",
      });
      await seed.organizationApiKey({
        id: "cachekey",
        organizationId: "cacheorg",
        key,
      });
      await seed.organizationApiKey({
        id: "cacheotherkey",
        organizationId: "cacheorg",
        key: otherKey,
      });
      await seed.namespace({
        id: "cachens",
        organizationId: "cacheorg",
        name: "Docs",
        slug: "docs",
      });
    });

    it("serves the cached key until it is expired (control)", async () => {
      expect((await get("/v1/namespace")).status).toBe(200);

      // changed behind the app's back: nothing expires the entry
      await sql(`DELETE FROM "OrganizationApiKey" WHERE id = 'cachekey'`);

      expect((await get("/v1/namespace")).status).toBe(200);
    });

    it("keeps raw API keys out of Redis", async () => {
      await get("/v1/namespace");

      const keys = await redisCommand<string[]>(["KEYS", "*"]);
      expect(keys.some((k) => /^apiKey:[0-9a-f]{64}$/.test(k))).toBe(true);
      expect(JSON.stringify(keys)).not.toContain(key);
    });

    it("rejects a deleted API key on the next request (K4)", async () => {
      expect((await get("/v1/namespace")).status).toBe(200);

      await callerFor("apiKeys").deleteApiKey({
        orgId: "cacheorg",
        id: "cachekey",
      });

      const res = await get("/v1/namespace");
      expect(res.status).toBe(401);
      expect((await readJson(res)).error?.message).toBe(
        "Unauthorized: Invalid API key.",
      );
      expect((await get("/v1/namespace", otherKey)).status).toBe(200);
    });

    it("rejects every key of a deleted organization on the next request", async () => {
      expect((await get("/v1/namespace")).status).toBe(200);
      expect((await get("/v1/namespace/cachens", otherKey)).status).toBe(200);

      await app.modules.deleteOrganization({ organizationId: "cacheorg" });

      expect((await get("/v1/namespace")).status).toBe(401);
      expect((await get("/v1/namespace/cachens", otherKey)).status).toBe(401);
    });

    it("applies a plan change on the next request (K5)", async () => {
      const limit = async () =>
        (await get("/v1/namespace")).headers.get("x-ratelimit-limit");
      expect(await limit()).toBe("60");
      const pro = app.modules.PLANS.find((plan) => plan.name === "Pro")!;

      await app.modules.updateOrganizationPlan({
        event: "customer.subscription.updated",
        organization: { id: "cacheorg", plan: "free", paymentFailedAt: null },
        items: [
          {
            price: {
              id: pro.price.ids?.[0],
              recurring: { usage_type: "licensed", interval: "month" },
            },
          },
        ] as never,
      });

      expect(await limit()).toBe(String(pro.limits.api));
    });

    it("serves a cached namespace with its dates (B-4)", async () => {
      const first = await get("/v1/namespace/cachens");
      const second = await get("/v1/namespace/cachens");

      expect([first.status, second.status]).toEqual([200, 200]);
      expect(await readJson(second)).toEqual(await readJson(first));
    });

    it("serves the renamed namespace on the next request (K9)", async () => {
      await get("/v1/namespace/cachens");

      const patch = await app.fetch({
        method: "PATCH",
        path: "/v1/namespace/cachens",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: { name: "Docs v2" },
      });
      expect(patch.status).toBe(200);

      const res = await get("/v1/namespace/cachens");
      expect((await readJson(res)).data).toMatchObject({ name: "Docs v2" });
    });

    it("rejects a deleted namespace on the next request (K9)", async () => {
      expect((await get("/v1/namespace/cachens")).status).toBe(200);

      // B-1: answers 500 after marking the namespace DELETING
      await app.fetch({
        method: "DELETE",
        path: "/v1/namespace/cachens",
        headers: { authorization: `Bearer ${key}` },
      });

      const res = await get("/v1/namespace/cachens");
      expect(res.status).toBe(401);
      expect((await readJson(res)).error?.message).toBe(
        "Unauthorized: You don't have access to this namespace.",
      );
    });

    it("doesn't let a read that raced the change store it (SET NX after a tombstone)", async () => {
      const { redisCache, TOMBSTONE } = app.modules;
      const schema = z.object({ name: z.string() });
      const options = (load: () => Promise<{ name: string }>) => ({
        key: "race:item",
        ttl: 300,
        schema,
        load,
      });

      const stale = await redisCache.getOrSet(
        options(async () => {
          await redisCache.invalidate({ keys: ["race:item"] });
          return { name: "stale" };
        }),
      );

      expect(stale).toEqual({ name: "stale" });
      expect(await redisCommand(["GET", "race:item"])).toBe(TOMBSTONE);
      expect(
        await redisCache.getOrSet(
          options(() => Promise.resolve({ name: "fresh" })),
        ),
      ).toEqual({ name: "fresh" });
    });

    it("stores concurrent writes without disturbing other requests' commands", async () => {
      const { redisCache } = app.modules;
      const schema = z.object({ n: z.number() });
      const N = 40;
      await redisCommand(["SET", "probe", "ok"]);

      const [values, probes] = await Promise.all([
        Promise.all(
          Array.from({ length: N }, (_, n) =>
            redisCache.getOrSet({
              key: `many:${n}`,
              ttl: 300,
              schema,
              tags: () => [`many-tag:${n}`],
              load: () => Promise.resolve({ n }),
            }),
          ),
        ),
        Promise.all(
          Array.from({ length: N }, () => redisCommand(["GET", "probe"])),
        ),
      ]);

      expect(values).toEqual(Array.from({ length: N }, (_, n) => ({ n })));
      expect(probes).toEqual(Array.from({ length: N }, () => "ok"));
      for (let n = 0; n < N; n++) {
        expect(await getRedisJson(`many:${n}`)).toEqual({ n });
        expect(await redisCommand(["SMEMBERS", `tag:many-tag:${n}`])).toEqual([
          `many:${n}`,
        ]);
      }
    });

    describe("hosting routes (K10)", () => {
      beforeEach(async () => {
        const seed = createSeeder();
        await seed.hosting({
          id: "cachehosting",
          namespaceId: "cachens",
          slug: "cache-docs",
        });
        await seed.domain({
          id: "cachedomain",
          hostingId: "cachehosting",
          slug: "docs.cache.example.test",
        });
        vercelFunctionsFake.reset();
        for (const cacheKey of ["domain:docs.cache.example.test", "slug:x"]) {
          await app.modules.runtimeCache.getOrSet({
            key: cacheKey,
            ttl: 3600,
            schema: z.object({ id: z.string() }),
            tags: () => ["hosting:cachehosting"],
            load: () => Promise.resolve({ id: "cachehosting" }),
          });
        }
      });

      it("expires the hosting's routes when its domain is removed", async () => {
        await callerFor("domains").remove({ namespaceId: "cachens" });

        expect(vercelFunctionsFake.expiredTags).toEqual([
          "hosting:cachehosting",
        ]);
        expect(vercelFunctionsFake.cache.size).toBe(0);
      });

      it("expires the hosting's routes when a domain is added", async () => {
        await sql(`DELETE FROM "Domain" WHERE id = 'cachedomain'`);

        await callerFor("domains").add({
          namespaceId: "cachens",
          domain: "new.cache.example.test",
        });

        expect(vercelFunctionsFake.expiredTags).toEqual([
          "hosting:cachehosting",
        ]);
        expect(vercelFunctionsFake.cache.size).toBe(0);
      });
    });
  });
}
