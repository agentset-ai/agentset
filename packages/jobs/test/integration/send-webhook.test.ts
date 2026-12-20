/**
 * send-webhook on the harness (L4-06): a delivery is signed and POSTed; a
 * success resets the webhook's failure count; a failing endpoint is retried
 * (each retry a wait that ends the run's pool), then the failure count goes
 * up, the owner is emailed at 5/10/15 failures and the webhook is disabled
 * at 20, on the same cached `db` across every wait. EU also takes ID-only
 * payloads and loads the webhook and the stored event. Other organizations'
 * webhooks keep their state (tenant scoping); a webhook deleted while the
 * delivery retries fails the run like Prisma's P2025 did (R8).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  installFetchFake,
  json,
  resendSink,
  tinybirdFake,
} from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";

import type { Jobs } from "./harness";
import type { Seeder } from "./world";
import {
  duringNextWait,
  loadJobs,
  resetRuntime,
  runTask,
  setRedisJson,
  sql,
  waitCount,
} from "./harness";
import { ORG, OTHER_ORG, OTHER_WEBHOOK, seedWorld, WEBHOOK } from "./world";

const HOOKS_HOST = "hooks.agentset.invalid";
const URL = `https://${HOOKS_HOST}/in`;
const SECRET = "whsec_jobs_test";
const OWNER_EMAIL = "owner@example.test";

const EVENT = {
  id: "evt_1",
  event: "document.ready",
  createdAt: "2026-01-01T00:00:00.000Z",
  data: { id: "doc_1", status: "COMPLETED" },
};

const inlinePayload = {
  webhookId: WEBHOOK,
  eventId: EVENT.id,
  event: EVENT.event,
  url: URL,
  secret: SECRET,
  payload: EVENT,
};

/** The webhook endpoint: answers `status`, records every request. */
const endpoint = {
  status: 200,
  requests: [] as { headers: Headers; body: unknown }[],
  reset() {
    this.status = 200;
    this.requests = [];
  },
};

/** Timestamps as booleans: set? (pg parses them in the process zone, R7) */
const webhookState = async (id: string) =>
  (
    await sql<{
      consecutiveFailures: number;
      lastFailedAt: boolean;
      disabledAt: boolean;
    }>(
      `SELECT "consecutiveFailures",
              "lastFailedAt" IS NOT NULL AS "lastFailedAt",
              "disabledAt" IS NOT NULL AS "disabledAt"
         FROM "Webhook" WHERE id = $1`,
      [id],
    )
  )[0];

/** The failure was stored now, in UTC like Prisma wrote it. */
const failedJustNow = async (id: string) =>
  (
    await sql<{ recent: boolean }>(
      `SELECT "lastFailedAt" > timezone('utc', now()) - interval '1 minute'
          AND "lastFailedAt" <= timezone('utc', now()) AS recent
         FROM "Webhook" WHERE id = $1`,
      [id],
    )
  )[0]?.recent;

const webhookEnabled = async (organizationId: string) =>
  (
    await sql<{ webhookEnabled: boolean }>(
      `SELECT "webhookEnabled" FROM organization WHERE id = $1`,
      [organizationId],
    )
  )[0]?.webhookEnabled;

const setFailures = (id: string, consecutiveFailures: number) =>
  sql(
    `UPDATE "Webhook" SET "consecutiveFailures" = $2,
                          "lastFailedAt" = '2026-01-01 00:00:00'
      WHERE id = $1`,
    [id, consecutiveFailures],
  );

for (const region of ["us", "eu"] as const) {
  describe(`send-webhook (${region})`, () => {
    let jobs: Jobs;
    let seed: Seeder;

    beforeAll(async () => {
      jobs = await loadJobs(region);
      installFetchFake([
        {
          host: HOOKS_HOST,
          handle: async (request) => {
            endpoint.requests.push({
              headers: request.headers,
              body: await request.json(),
            });
            return json({ received: true }, endpoint.status);
          },
        },
      ]);
    });
    afterAll(() => jobs.dispose());

    beforeEach(async () => {
      await truncateAll();
      await resetRuntime();
      endpoint.reset();
      seed = await seedWorld();
      await sql(`UPDATE "Webhook" SET url = $1, secret = $2`, [URL, SECRET]);
      await seed.user({ id: "owner", email: OWNER_EMAIL });
      await seed.member({ organizationId: ORG, userId: "owner" });
      await setFailures(WEBHOOK, 3);
      await setFailures(OTHER_WEBHOOK, 3);
    });

    it("delivers the event signed and resets the failure count", async () => {
      const run = await runTask(jobs.tasks.sendWebhook, inlinePayload);

      expect(run.error).toBeUndefined();
      expect(run.output).toEqual({
        success: true,
        status: 200,
        // EU keeps the endpoint's response out of the run output
        ...(region === "us" && { response: '{"received":true}' }),
      });
      expect(endpoint.requests).toHaveLength(1);
      const [request] = endpoint.requests;
      expect(request!.body).toEqual(EVENT);
      expect(request!.headers.get("content-type")).toBe("application/json");
      expect(request!.headers.get("agentset-signature")).toMatch(
        /^[0-9a-f]{64}$/,
      );

      expect(await webhookState(WEBHOOK)).toEqual({
        consecutiveFailures: 0,
        lastFailedAt: false,
        disabledAt: false,
      });
      expect((await webhookState(OTHER_WEBHOOK))!.consecutiveFailures).toBe(3);
      expect(waitCount()).toBe(0);
      expect(resendSink.emails).toEqual([]);
      expect(tinybirdFake.events).toHaveLength(region === "us" ? 1 : 0);
    });

    it("retries a failing endpoint, then counts the failure on the cached db", async () => {
      endpoint.status = 500;

      const run = await runTask(jobs.tasks.sendWebhook, inlinePayload);

      expect(run.error).toBeUndefined();
      // 10 attempts, a wait (a new pool) between each
      expect(endpoint.requests).toHaveLength(10);
      expect(waitCount()).toBe(9);
      expect(await webhookState(WEBHOOK)).toEqual({
        consecutiveFailures: 4,
        lastFailedAt: true,
        disabledAt: false,
      });
      expect(await failedJustNow(WEBHOOK)).toBe(true);
      expect((await webhookState(OTHER_WEBHOOK))!.consecutiveFailures).toBe(3);
      // below the first notification threshold
      expect(resendSink.emails).toEqual([]);
    });

    it("emails the owner at a notification threshold", async () => {
      endpoint.status = 503;
      await setFailures(WEBHOOK, 4);

      const run = await runTask(jobs.tasks.sendWebhook, inlinePayload);

      expect(run.error).toBeUndefined();
      expect((await webhookState(WEBHOOK))!.consecutiveFailures).toBe(5);
      expect(resendSink.emails).toMatchObject([
        { to: OWNER_EMAIL, subject: "Webhook is failing to deliver" },
      ]);
    });

    it("disables the webhook at the threshold, for its organization only", async () => {
      endpoint.status = 500;
      await setFailures(WEBHOOK, 19);

      const run = await runTask(jobs.tasks.sendWebhook, inlinePayload);

      expect(run.error).toBeUndefined();
      expect(await webhookState(WEBHOOK)).toMatchObject({
        consecutiveFailures: 20,
        disabledAt: true,
      });
      expect(await webhookEnabled(ORG)).toBe(false);
      expect(resendSink.emails).toMatchObject([
        { to: OWNER_EMAIL, subject: "Webhook has been disabled" },
      ]);

      expect(await webhookState(OTHER_WEBHOOK)).toMatchObject({
        consecutiveFailures: 3,
        disabledAt: false,
      });
      expect(await webhookEnabled(OTHER_ORG)).toBe(true);
    });

    it("keeps the organization's flag while another webhook is active", async () => {
      endpoint.status = 500;
      await setFailures(WEBHOOK, 19);
      await seed.webhook({ id: "whsecond", organizationId: ORG });

      const run = await runTask(jobs.tasks.sendWebhook, inlinePayload);

      expect(run.error).toBeUndefined();
      expect((await webhookState(WEBHOOK))!.disabledAt).toBe(true);
      expect(await webhookEnabled(ORG)).toBe(true);
    });

    it("sends no email for a webhook that is already disabled", async () => {
      endpoint.status = 500;
      await sql(
        `UPDATE "Webhook" SET "disabledAt" = '2026-01-01 00:00:00',
                              "consecutiveFailures" = 20
          WHERE id = $1`,
        [WEBHOOK],
      );

      const run = await runTask(jobs.tasks.sendWebhook, inlinePayload);

      expect(run.output).toEqual({
        success: false,
        status: 503,
        response: "Webhook has been disabled",
      });
      expect((await webhookState(WEBHOOK))!.consecutiveFailures).toBe(21);
      expect(resendSink.emails).toEqual([]);
    });

    it("fails the run when the webhook is deleted while the delivery retries", async () => {
      endpoint.status = 500;
      duringNextWait(() =>
        sql(`DELETE FROM "Webhook" WHERE id = $1`, [WEBHOOK]),
      );

      const run = await runTask(jobs.tasks.sendWebhook, inlinePayload);

      expect(run.ok).toBe(false);
      expect((run.error as Error).message).toBe("Webhook not found");
      expect(resendSink.emails).toEqual([]);
      expect((await webhookState(OTHER_WEBHOOK))!.consecutiveFailures).toBe(3);
    });

    if (region === "eu") {
      const idPayload = { webhookId: WEBHOOK, eventId: EVENT.id };

      it("loads the webhook and the stored event of an ID-only payload", async () => {
        await setRedisJson(`webhook-event:${EVENT.id}`, EVENT);

        const run = await runTask(jobs.tasks.sendWebhook, idPayload);

        expect(run.error).toBeUndefined();
        expect(run.output).toEqual({ success: true, status: 200 });
        expect(endpoint.requests.map((request) => request.body)).toEqual([
          EVENT,
        ]);
        expect((await webhookState(WEBHOOK))!.consecutiveFailures).toBe(0);
      });

      it("fails an ID-only payload whose webhook is gone, without delivering", async () => {
        await setRedisJson(`webhook-event:${EVENT.id}`, EVENT);
        await sql(`DELETE FROM "Webhook" WHERE id = $1`, [WEBHOOK]);

        const run = await runTask(jobs.tasks.sendWebhook, idPayload);

        expect(run.ok).toBe(false);
        expect((run.error as Error).message).toBe("Webhook not found");
        expect(endpoint.requests).toEqual([]);
      });
    }
  });
}
