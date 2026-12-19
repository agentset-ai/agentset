import { beforeEach, describe, expect, it } from "vitest";

import {
  createSeeder,
  flushWorkerRedis,
  getTestPool,
  redisCommand,
  SEED_TABLES,
  truncateAll,
  workerDatabaseName,
} from "@agentset/test-utils";

const TABLES = [
  "user",
  "session",
  "account",
  "verification",
  "connection",
  "document",
  "ingest_job",
  "namespace",
  "Hosting",
  "Domain",
  "organization",
  "OrganizationApiKey",
  "member",
  "invitation",
  "Webhook",
  "NamespaceWebhook",
];

describe("integration harness", () => {
  beforeEach(async () => {
    await truncateAll();
    await flushWorkerRedis();
  });

  it("runs on this worker's own database", async () => {
    const { rows } = await getTestPool().query<{ db: string }>(
      "SELECT current_database() AS db",
    );
    expect(rows[0]?.db).toBe(workerDatabaseName());
  });

  it("has a factory for each of the 16 tables", async () => {
    expect(SEED_TABLES).toHaveLength(TABLES.length);

    const seed = createSeeder();
    await seed.organization({ id: "orgseed" });
    await seed.user({ id: "userseed" });
    await seed.session({ userId: "userseed" });
    await seed.account({ userId: "userseed" });
    await seed.verification();
    await seed.member({ organizationId: "orgseed", userId: "userseed" });
    await seed.invitation({ organizationId: "orgseed", inviterId: "userseed" });
    await seed.organizationApiKey({ organizationId: "orgseed" });
    await seed.namespace({ id: "nsseed", organizationId: "orgseed" });
    await seed.connection({ namespaceId: "nsseed" });
    await seed.ingestJob({ id: "jobseed", namespaceId: "nsseed" });
    await seed.document({ namespaceId: "nsseed", ingestJobId: "jobseed" });
    await seed.hosting({ id: "hostingseed", namespaceId: "nsseed" });
    await seed.domain({ hostingId: "hostingseed" });
    await seed.webhook({ id: "webhookseed", organizationId: "orgseed" });
    await seed.namespaceWebhook({
      namespaceId: "nsseed",
      webhookId: "webhookseed",
    });

    const pool = getTestPool();
    for (const table of TABLES) {
      const { rows } = await pool.query<{ count: string }>(
        `SELECT count(*) FROM "${table}"`,
      );
      expect([table, rows[0]?.count]).toEqual([table, "1"]);
    }
  });

  it("writes UTC timestamps whatever the process time zone", async () => {
    const seed = createSeeder();
    await seed.organization({
      id: "orgtz",
      createdAt: new Date("2025-03-30T00:30:00.000Z"),
    });

    const { rows } = await getTestPool().query<{ text: string }>(
      `SELECT "createdAt"::text AS text FROM organization`,
    );
    expect(rows[0]?.text).toBe("2025-03-30 00:30:00");
  });

  it("talks to this worker's Redis logical DB through SRH", async () => {
    await redisCommand(["SET", "harness:probe", "1"]);
    expect(await redisCommand(["GET", "harness:probe"])).toBe("1");
    expect(await redisCommand(["DBSIZE"])).toBe(1);
  });
});
