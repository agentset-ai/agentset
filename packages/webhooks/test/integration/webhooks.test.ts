/**
 * packages/webhooks on Drizzle (L4-04): the 7 queries of emit.ts and
 * failure.ts on the harness Postgres, the org cache on Redis (SRH). CI runs
 * this in UTC and Africa/Cairo (R10). Port checklist: optional and null
 * filters, R8 row counts (a missing webhook throws like Prisma's P2025),
 * tenant scoping of every write, DbOrTx (inside a transaction).
 */
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Db } from "@agentset/db/drizzle";
import {
  createDb,
  NotFoundError,
  organization,
  webhook,
} from "@agentset/db/drizzle";
import { getTestPool, truncateAll } from "@agentset/test-utils/pg";
import { flushWorkerRedis, getRedisJson } from "@agentset/test-utils/redis";
import { createSeeder, seedDate } from "@agentset/test-utils/seed";

import type { CachedWebhook } from "../../src/cache";
import type { SendWebhookBody, WebhookTrigger } from "../../src/types";
import {
  disableWebhook,
  emitBulkDocumentWebhooks,
  emitIngestJobWebhook,
  getActiveWebhooks,
  getOrganizationOwner,
  handleWebhookFailure,
  resetWebhookFailureCount,
  webhookCache,
} from "../../src/server";

const db: Db = createDb(getTestPool());
let seed = createSeeder();

const ORG = "orgwh";
const OTHER_ORG = "orgother";
const NS = "nswh";
const OTHER_NS = "nsother";

const triggers = (...list: WebhookTrigger[]) => list;
const url = (id: string) => `https://hooks.example.test/${id}`;
const secret = (id: string) => `whsec_test_${id}`;
/** A webhook row with a url and secret derived from its id. */
const seedWebhook = (id: string, row: Record<string, unknown>) =>
  seed.webhook({ id, url: url(id), secret: secret(id), ...row });

beforeEach(async () => {
  seed = createSeeder();
  await seed.organization({ id: ORG, slug: "wh", webhookEnabled: true });
  await seed.organization({
    id: OTHER_ORG,
    slug: "other",
    webhookEnabled: true,
  });
  await seed.namespace({ id: NS, organizationId: ORG, slug: "ns-wh" });
  await seed.namespace({ id: OTHER_NS, organizationId: ORG, slug: "ns-o" });
});

afterEach(async () => {
  await truncateAll();
  await flushWorkerRedis();
});

/** Webhook columns as stored; timestamps as epoch ms of the UTC wall clock. */
const stored = async (id: string) => {
  const ms = (column: string) =>
    `(extract(epoch FROM "${column}" AT TIME ZONE 'UTC') * 1000)::float8 AS "${column}"`;
  const { rows } = await getTestPool().query<{
    consecutiveFailures: number;
    lastFailedAt: number | null;
    disabledAt: number | null;
    updatedAt: number;
  }>(
    `SELECT "consecutiveFailures", ${ms("lastFailedAt")}, ${ms("disabledAt")},
            ${ms("updatedAt")}
       FROM "Webhook" WHERE id = $1`,
    [id],
  );
  return rows[0];
};

const webhookEnabled = async (id: string) => {
  const { rows } = await getTestPool().query<{ webhookEnabled: boolean }>(
    `SELECT "webhookEnabled" FROM organization WHERE id = $1`,
    [id],
  );
  return rows[0]?.webhookEnabled;
};

describe("getActiveWebhooks / emit (webhook.findMany)", () => {
  beforeEach(async () => {
    // all namespaces
    await seedWebhook("wh_all", {
      organizationId: ORG,
      triggers: triggers("document.ready", "ingest_job.queued"),
    });
    // only NS
    await seedWebhook("wh_ns", {
      organizationId: ORG,
      triggers: triggers("document.ready"),
    });
    await seed.namespaceWebhook({ namespaceId: NS, webhookId: "wh_ns" });
    // disabled
    await seedWebhook("wh_off", {
      organizationId: ORG,
      triggers: triggers("document.ready"),
      disabledAt: seedDate(5),
    });
    // another organization's
    await seedWebhook("wh_other", {
      organizationId: OTHER_ORG,
      triggers: triggers("document.ready"),
    });
  });

  it("returns the org's enabled webhooks for the trigger; namespace optional", async () => {
    const ids = async (namespaceId?: string) =>
      (
        await getActiveWebhooks({
          db,
          organizationId: ORG,
          trigger: "document.ready",
          namespaceId,
        })
      )
        .map((w) => w.id)
        .sort();

    // no namespace (undefined): every enabled webhook of the org
    expect(await ids()).toEqual(["wh_all", "wh_ns"]);
    expect(await ids(NS)).toEqual(["wh_all", "wh_ns"]);
    expect(await ids(OTHER_NS)).toEqual(["wh_all"]);

    expect(
      await getActiveWebhooks({
        db,
        organizationId: ORG,
        trigger: "ingest_job.queued",
      }),
    ).toEqual([{ id: "wh_all", url: url("wh_all"), secret: secret("wh_all") }]);
  });

  it("caches what the query read, Dates as ISO strings in UTC", async () => {
    await getActiveWebhooks({
      db,
      organizationId: ORG,
      trigger: "document.ready",
    });

    const cached = await vi.waitFor(async () => {
      const value = await getRedisJson<CachedWebhook[]>(`webhook:org:${ORG}`);
      expect(value).not.toBeNull();
      return value!;
    });
    expect([...cached].sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      {
        id: "wh_all",
        url: url("wh_all"),
        secret: secret("wh_all"),
        triggers: ["document.ready", "ingest_job.queued"],
        disabledAt: null,
        namespaceIds: [],
      },
      {
        id: "wh_ns",
        url: url("wh_ns"),
        secret: secret("wh_ns"),
        triggers: ["document.ready"],
        disabledAt: null,
        namespaceIds: [NS],
      },
      {
        id: "wh_off",
        url: url("wh_off"),
        secret: secret("wh_off"),
        triggers: ["document.ready"],
        disabledAt: seedDate(5).toISOString(),
        namespaceIds: [],
      },
    ]);

    // a cache hit does not query: rows deleted since stay visible
    await db.delete(webhook).where(eq(webhook.organizationId, ORG));
    expect(
      await getActiveWebhooks({
        db,
        organizationId: ORG,
        trigger: "document.ready",
      }),
    ).toHaveLength(2);
  });

  it("returns nothing when the organization has webhooks turned off", async () => {
    await db
      .update(organization)
      .set({ webhookEnabled: false })
      .where(eq(organization.id, ORG));

    expect(
      await getActiveWebhooks({
        db,
        organizationId: ORG,
        trigger: "document.ready",
      }),
    ).toEqual([]);
    // the other org is unaffected
    expect(
      await getActiveWebhooks({
        db,
        organizationId: OTHER_ORG,
        trigger: "document.ready",
      }),
    ).toEqual([
      { id: "wh_other", url: url("wh_other"), secret: secret("wh_other") },
    ]);
  });

  it("sends one delivery per matching webhook and document", async () => {
    const sent: SendWebhookBody[] = [];
    const triggerSendWebhook = (body: SendWebhookBody | SendWebhookBody[]) => {
      sent.push(...[body].flat());
      return Promise.resolve();
    };
    const document = {
      id: "doc1",
      name: "a.txt",
      namespaceId: NS,
      organizationId: ORG,
      status: "COMPLETED" as const,
      source: { type: "TEXT" as const, text: "hi" },
      createdAt: seedDate(1),
      updatedAt: seedDate(2),
    };

    await emitBulkDocumentWebhooks({
      db,
      triggerSendWebhook,
      trigger: "document.ready",
      documents: [document, { ...document, id: "doc2" }],
      organizationId: ORG,
      namespaceId: OTHER_NS,
    });
    expect(sent.map((body) => body.webhookId)).toEqual(["wh_all", "wh_all"]);
    expect(sent[0]).toMatchObject({
      event: "document.ready",
      url: url("wh_all"),
      secret: secret("wh_all"),
      payload: {
        event: "document.ready",
        data: {
          id: "doc_doc1",
          namespaceId: `ns_${NS}`,
          organizationId: `org_${ORG}`,
          createdAt: seedDate(1).toISOString(),
          updatedAt: seedDate(2).toISOString(),
        },
      },
    });

    sent.length = 0;
    await emitIngestJobWebhook({
      db,
      triggerSendWebhook,
      trigger: "ingest_job.queued",
      ingestJob: {
        id: "job1",
        name: null,
        namespaceId: NS,
        organizationId: ORG,
        status: "QUEUED",
        createdAt: seedDate(1),
        updatedAt: seedDate(1),
      },
    });
    expect(sent.map((body) => body.webhookId)).toEqual(["wh_all"]);
  });
});

describe("handleWebhookFailure (webhook.update + increment)", () => {
  beforeEach(async () => {
    await seedWebhook("wh_a", { organizationId: ORG });
    await seedWebhook("wh_b", {
      organizationId: ORG,
      consecutiveFailures: 3,
    });
  });

  it("increments the count and stamps lastFailedAt and updatedAt (UTC)", async () => {
    const before = new Date();
    const result = await handleWebhookFailure({ db, webhookId: "wh_a" });
    const after = new Date();

    expect(result).toEqual({
      webhook: {
        id: "wh_a",
        url: url("wh_a"),
        consecutiveFailures: 1,
        disabledAt: null,
        organizationId: ORG,
      },
      shouldNotify: false,
      shouldDisable: false,
      wasDisabled: false,
    });

    const row = (await stored("wh_a"))!;
    expect(row.consecutiveFailures).toBe(1);
    for (const value of [row.lastFailedAt!, row.updatedAt]) {
      expect(value).toBeGreaterThanOrEqual(before.getTime());
      expect(value).toBeLessThanOrEqual(after.getTime());
    }
    // the other webhook is untouched
    expect((await stored("wh_b"))!.consecutiveFailures).toBe(3);
  });

  it("notifies at 5, disables at the threshold, reports an already disabled webhook", async () => {
    await getTestPool().query(
      `UPDATE "Webhook" SET "consecutiveFailures" = 4 WHERE id = 'wh_a'`,
    );
    expect(await handleWebhookFailure({ db, webhookId: "wh_a" })).toMatchObject(
      { shouldNotify: true, shouldDisable: false },
    );

    await getTestPool().query(
      `UPDATE "Webhook" SET "consecutiveFailures" = 19 WHERE id = 'wh_a'`,
    );
    expect(await handleWebhookFailure({ db, webhookId: "wh_a" })).toMatchObject(
      { shouldDisable: true, wasDisabled: false },
    );

    await getTestPool().query(
      `UPDATE "Webhook" SET "disabledAt" = now() WHERE id = 'wh_a'`,
    );
    const disabled = await handleWebhookFailure({ db, webhookId: "wh_a" });
    expect(disabled).toMatchObject({
      shouldNotify: false,
      shouldDisable: false,
      wasDisabled: true,
    });
    expect(disabled.webhook.disabledAt).toBeInstanceOf(Date);
  });

  it("throws NotFoundError for a deleted webhook (R8, was P2025)", async () => {
    const error = await handleWebhookFailure({
      db,
      webhookId: "wh_gone",
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).toBe("Webhook not found");
  });

  it("takes a transaction (DbOrTx)", async () => {
    await expect(
      db.transaction(async (tx) => {
        await handleWebhookFailure({ db: tx, webhookId: "wh_a" });
        expect(
          (await tx.query.webhook.findFirst({
            where: { id: "wh_a" },
            columns: { consecutiveFailures: true },
          }))!.consecutiveFailures,
        ).toBe(1);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect((await stored("wh_a"))!.consecutiveFailures).toBe(0);
  });
});

describe("disableWebhook (update, count where disabledAt IS NULL, organization.update)", () => {
  beforeEach(async () => {
    await seedWebhook("wh_a", { organizationId: ORG });
    await seedWebhook("wh_b", { organizationId: ORG });
    await seedWebhook("wh_off", {
      organizationId: ORG,
      disabledAt: seedDate(9),
    });
    await seedWebhook("wh_other", { organizationId: OTHER_ORG });
    await webhookCache.setOrgWebhooks(ORG, []);
  });

  it("disables the webhook; the org keeps webhooks on while another is active", async () => {
    const before = new Date();
    await disableWebhook({ db, webhookId: "wh_a", organizationId: ORG });

    const row = (await stored("wh_a"))!;
    expect(row.disabledAt!).toBeGreaterThanOrEqual(before.getTime());
    expect((await stored("wh_b"))!.disabledAt).toBeNull();
    // an already disabled webhook is not counted as active, wh_b is
    expect(await webhookEnabled(ORG)).toBe(true);
    // cache invalidated
    expect(await webhookCache.getOrgWebhooks(ORG)).toBeNull();
  });

  it("turns the org's webhooks off with its last active webhook, and only that org's", async () => {
    await disableWebhook({ db, webhookId: "wh_a", organizationId: ORG });
    await disableWebhook({ db, webhookId: "wh_b", organizationId: ORG });

    expect(await webhookEnabled(ORG)).toBe(false);
    expect(await webhookEnabled(OTHER_ORG)).toBe(true);
    expect((await stored("wh_other"))!.disabledAt).toBeNull();
    // the earlier disabledAt stays as it was
    expect((await stored("wh_off"))!.disabledAt).toBe(seedDate(9).getTime());
  });

  it("throws NotFoundError for a deleted webhook (R8, was P2025)", async () => {
    await expect(
      disableWebhook({ db, webhookId: "wh_gone", organizationId: ORG }),
    ).rejects.toThrow(NotFoundError);
    expect(await webhookEnabled(ORG)).toBe(true);
  });
});

describe("resetWebhookFailureCount (updateMany where consecutiveFailures > 0)", () => {
  beforeEach(async () => {
    await seedWebhook("wh_failing", {
      organizationId: ORG,
      consecutiveFailures: 7,
      lastFailedAt: seedDate(3),
    });
    await seedWebhook("wh_ok", { organizationId: ORG });
    await seedWebhook("wh_other", {
      organizationId: OTHER_ORG,
      consecutiveFailures: 2,
      lastFailedAt: seedDate(4),
    });
  });

  it("resets a failing webhook only", async () => {
    await resetWebhookFailureCount({ db, webhookId: "wh_failing" });

    const row = (await stored("wh_failing"))!;
    expect(row.consecutiveFailures).toBe(0);
    expect(row.lastFailedAt).toBeNull();
    expect(row.updatedAt).toBeGreaterThan(seedDate(1).getTime());

    const other = (await stored("wh_other"))!;
    expect(other.consecutiveFailures).toBe(2);
    expect(other.lastFailedAt).toBe(seedDate(4).getTime());
  });

  it("writes nothing when there were no failures (updatedAt unchanged)", async () => {
    const before = (await stored("wh_ok"))!;
    await resetWebhookFailureCount({ db, webhookId: "wh_ok" });
    expect(await stored("wh_ok")).toEqual(before);
  });

  it("matches no row for a deleted webhook, without an error (as updateMany)", async () => {
    await expect(
      resetWebhookFailureCount({ db, webhookId: "wh_gone" }),
    ).resolves.toBeUndefined();
  });
});

describe("getOrganizationOwner (member.findFirst)", () => {
  beforeEach(async () => {
    await seed.user({ id: "u_admin", email: "admin@example.test" });
    await seed.user({ id: "u_owner", email: "owner@example.test" });
    await seed.user({ id: "u_other", email: "other-owner@example.test" });
    await seed.member({
      organizationId: ORG,
      userId: "u_admin",
      role: "admin",
    });
    await seed.member({
      organizationId: ORG,
      userId: "u_owner",
      role: "owner",
    });
    await seed.member({
      organizationId: OTHER_ORG,
      userId: "u_other",
      role: "owner",
    });
  });

  it("returns the org's owner with the organization's name and slug", async () => {
    expect(await getOrganizationOwner({ db, organizationId: ORG })).toEqual({
      email: "owner@example.test",
      organization: { name: "Test Org 1", slug: "wh" },
    });
  });

  it("returns null when the org has no owner", async () => {
    await getTestPool().query(
      `DELETE FROM member WHERE "organizationId" = $1 AND role = 'owner'`,
      [ORG],
    );
    expect(await getOrganizationOwner({ db, organizationId: ORG })).toBeNull();
    expect(
      await getOrganizationOwner({ db, organizationId: "org_missing" }),
    ).toBeNull();
  });
});
