import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createSeeder, getTestPool } from "@agentset/test-utils";
import { redisCommand } from "@agentset/test-utils/redis";

import type { LegacyApp } from "../harness/legacy";
import { loadLegacyApp, resetState } from "../harness/legacy";

const loadRouter = async () => {
  const { createCallerFactory } = await import("@/server/api/trpc");
  const { apiKeysRouter } = await import("@/server/api/routers/api-keys");
  const { db } = await import("@agentset/db/client");
  return { createCaller: createCallerFactory(apiKeysRouter), db };
};

const sha256 = (value: string) =>
  createHash("sha256").update(value).digest("hex");

const keyIds = async () =>
  (
    await getTestPool().query<{ id: string }>(
      `SELECT id FROM "OrganizationApiKey" ORDER BY id`,
    )
  ).rows.map((row) => row.id);

for (const region of ["us", "eu"] as const) {
  describe(`apiKeys router (${region})`, () => {
    let app: LegacyApp<Awaited<ReturnType<typeof loadRouter>>>;

    const callerFor = (userId: string) =>
      app.modules.createCaller({
        db: app.modules.db,
        headers: new Headers(),
        session: {
          user: { id: userId },
          session: { id: `session-${userId}` },
        } as never,
      });

    beforeAll(async () => {
      app = await loadLegacyApp(region, loadRouter);
    });
    afterAll(() => app.dispose());

    beforeEach(async () => {
      await resetState();
      const seed = createSeeder();
      for (const team of ["teama", "teamb"]) {
        await seed.organization({ id: team, slug: team });
        await seed.user({ id: `${team}admin`, email: `${team}@example.test` });
        await seed.member({
          id: `${team}adminmember`,
          organizationId: team,
          userId: `${team}admin`,
          role: "admin",
        });
        await seed.organizationApiKey({
          id: `${team}key`,
          organizationId: team,
          key: `agentset_${team}routerkey`,
        });
      }
      await seed.user({ id: "teamaviewer", email: "viewer@example.test" });
      await seed.member({
        id: "teamaviewermember",
        organizationId: "teama",
        userId: "teamaviewer",
        role: "member",
      });
    });

    it("deletes a key listed under orgId", async () => {
      const result = await callerFor("teamaadmin").deleteApiKey({
        orgId: "teama",
        id: "teamakey",
      });

      expect(result).toEqual({ success: true });
      expect(await keyIds()).toEqual(["teambkey"]);
      // the key's cache entry is a tombstone now, for as long as an entry
      // lives (cache-invalidation.test.ts covers the next request failing
      // auth)
      const entry = `apiKey:${sha256("agentset_teamarouterkey")}`;
      expect(await redisCommand(["GET", entry])).toBe(
        "agentset:cache:tombstone",
      );
      expect(await redisCommand<number>(["TTL", entry])).toBeGreaterThan(290);
    });

    it("answers NOT_FOUND for a key id that orgId doesn't list", async () => {
      await expect(
        callerFor("teamaadmin").deleteApiKey({
          orgId: "teama",
          id: "teambkey",
        }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      expect(await keyIds()).toEqual(["teamakey", "teambkey"]);
    });

    it("requires an admin of orgId", async () => {
      await expect(
        callerFor("teamaviewer").deleteApiKey({
          orgId: "teama",
          id: "teamakey",
        }),
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
      await expect(
        callerFor("teamaadmin").deleteApiKey({
          orgId: "teamb",
          id: "teambkey",
        }),
      ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

      expect(await keyIds()).toEqual(["teamakey", "teambkey"]);
    });

    it("lists the keys of orgId without the raw key", async () => {
      const keys = await callerFor("teamaadmin").getApiKeys({ orgId: "teama" });

      expect(keys.map((key) => key.id)).toEqual(["teamakey"]);
      expect(keys[0]).not.toHaveProperty("key");
    });
  });
}
