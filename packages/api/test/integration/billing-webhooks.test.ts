/**
 * L2-14's dashboard procedures over the RPC mount on the G-authz world
 * (real Postgres and Redis; Stripe, Tinybird, Trigger.dev and Resend
 * faked): billing (I14–I19) and webhooks (I24–I32). Who may call what is
 * G-authz's; this is what each returns and changes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getTestPool } from "@agentset/test-utils";
import {
  resendSink,
  stripeFake,
  tinybirdFake,
  triggerRecorder,
  vercelFunctionsFake,
} from "@agentset/test-utils/fakes";

import type { Outcome } from "../authz/matrix";
import type { Seeder, UserAlias } from "../authz/world";
import { APP_BASE_URL, loadAuthz, mountRouter } from "../authz/harness";
import { SESSION_COOKIE } from "../authz/matrix";
import { seedWorld, USERS, WEBHOOK_SECRET, WORLD } from "../authz/world";

const OWN_ORG = `org_${WORLD.org}`;
const CUSTOMER = "cus_billing";
const BILLING_PAGE = `${APP_BASE_URL}/${WORLD.org}/billing`;

const headersFor = (user: UserAlias) => ({
  "x-organization-id": OWN_ORG,
  cookie: `${SESSION_COOKIE}=${user}`,
});

const okOutput = <T = unknown>(outcome: Outcome) => {
  if (!outcome.ok) {
    throw new Error(`${outcome.status} ${outcome.code} "${outcome.message}"`);
  }
  return outcome.output as T;
};

const errorOf = (outcome: Outcome) => {
  if (outcome.ok) throw new Error("expected an error");
  const { status, code, message } = outcome;
  return { status, code, message };
};

const sql = async <T extends object>(text: string, values: unknown[] = []) =>
  (await getTestPool().query<T>(text, values)).rows;

const setOrganization = (fields: { stripeId?: string; plan?: string }) =>
  Promise.all(
    Object.entries(fields).map(([column, value]) =>
      sql(`UPDATE organization SET "${column}" = $1 WHERE id = $2`, [
        value,
        WORLD.org,
      ]),
    ),
  );

/** Every argument Stripe got for `method`, in call order. */
const stripeArgs = (method: string) =>
  stripeFake.calls
    .filter((call) => call.method === method)
    .map((call) => call.args[0]);

/** A rejected Stripe request with the message Stripe would show. */
const stripeError = (message: string) => () =>
  Promise.reject(Object.assign(new Error(message), { raw: { message } }));

const webhookRow = async (id: string) =>
  (
    await sql<{
      name: string;
      secret: string;
      disabledAt: Date | null;
      consecutiveFailures: number;
    }>(
      `SELECT name, secret, "disabledAt", "consecutiveFailures" FROM "Webhook" WHERE id = $1`,
      [id],
    )
  )[0];

const webhookNamespaceIds = async (webhookId: string) =>
  (
    await sql<{ namespaceId: string }>(
      `SELECT "namespaceId" FROM "NamespaceWebhook" WHERE "webhookId" = $1 ORDER BY "namespaceId"`,
      [webhookId],
    )
  ).map((row) => row.namespaceId);

const webhookEnabled = async () =>
  (
    await sql<{ webhookEnabled: boolean }>(
      `SELECT "webhookEnabled" FROM organization WHERE id = $1`,
      [WORLD.org],
    )
  )[0]?.webhookEnabled;

for (const region of ["us", "eu"] as const) {
  describe(`billing and webhook procedures (${region})`, () => {
    let app: Awaited<ReturnType<typeof loadAuthz>>;
    let mounted: ReturnType<typeof mountRouter>;
    let seed: Seeder;

    const call = (path: string, user: UserAlias, input?: unknown) =>
      mounted.call(path, input, headersFor(user));

    beforeAll(async () => {
      app = await loadAuthz(region);
      mounted = mountRouter(app.modules, app.modules.router);
    });
    afterAll(() => app.dispose());
    beforeEach(async () => {
      seed = await seedWorld(region);
      Object.assign(stripeFake.responses, {
        "prices.list": { data: [{ id: "price_pro_monthly" }] },
        "subscriptions.list": { data: [] },
        "billingPortal.sessions.create": {
          url: "https://billing.stripe.test/session",
        },
        "checkout.sessions.create": {
          id: "cs_billing",
          url: "https://checkout.stripe.test/session",
        },
      });
    });

    describe("billing", () => {
      const upgrade = (baseUrl: string) =>
        call("internal.billing.upgrade", "owner", {
          plan: "pro",
          period: "monthly",
          baseUrl,
        });

      it("opens Checkout for an organization without a subscription, tagged with the region (I14)", async () => {
        const returnUrl = `${APP_BASE_URL}/${WORLD.org}/billing/upgrade`;

        expect(okOutput(await upgrade(returnUrl))).toEqual({
          sessionId: "cs_billing",
        });

        expect(stripeArgs("prices.list")).toEqual([
          { lookup_keys: ["pro_monthly"] },
        ]);
        // no Stripe customer yet: no subscription to look up
        expect(stripeArgs("subscriptions.list")).toEqual([]);
        expect(stripeArgs("checkout.sessions.create")).toEqual([
          expect.objectContaining({
            customer_email: `owner@authz.example.test`,
            client_reference_id: WORLD.org,
            mode: "subscription",
            cancel_url: returnUrl,
            success_url: `${APP_BASE_URL}/${WORLD.org}?upgraded=true&plan=pro&period=monthly`,
            line_items: [
              { price: "price_pro_monthly", quantity: 1 },
              { price: expect.any(String) },
            ],
            metadata: { agentsetCustomerId: USERS.owner, region },
            subscription_data: { metadata: { region } },
          }),
        ]);
      });

      it("switches a live subscription in the portal (I14)", async () => {
        await setOrganization({ stripeId: CUSTOMER });
        stripeFake.responses["subscriptions.list"] = {
          data: [{ id: "sub_live" }],
        };
        const returnUrl = `${APP_BASE_URL}/${WORLD.org}/billing/upgrade?x=1`;

        expect(okOutput(await upgrade(returnUrl))).toEqual({
          url: "https://billing.stripe.test/session",
        });
        expect(stripeArgs("subscriptions.list")).toEqual([
          { customer: CUSTOMER, status: "active" },
        ]);
        expect(stripeArgs("billingPortal.sessions.create")).toEqual([
          {
            customer: CUSTOMER,
            return_url: returnUrl,
            flow_data: {
              type: "subscription_update",
              subscription_update: { subscription: "sub_live" },
            },
          },
        ]);
        expect(stripeArgs("checkout.sessions.create")).toEqual([]);
      });

      it.each([
        "https://example.com/authzorg/billing",
        "http://localhost:3000.example.com/authzorg",
        "http://localhost:3001/authzorg/billing",
        "javascript:alert(1)",
        "/authzorg/billing",
        "not a url",
      ])(
        "sends Stripe back to the billing page instead of %s (S-7)",
        async (baseUrl) => {
          await upgrade(baseUrl);
          expect(stripeArgs("checkout.sessions.create")).toEqual([
            expect.objectContaining({ cancel_url: BILLING_PAGE }),
          ]);

          await setOrganization({ stripeId: CUSTOMER });
          stripeFake.responses["subscriptions.list"] = {
            data: [{ id: "sub_live" }],
          };
          await upgrade(baseUrl);
          expect(stripeArgs("billingPortal.sessions.create")).toEqual([
            expect.objectContaining({ return_url: BILLING_PAGE }),
          ]);
        },
      );

      it("lists invoices, none without a customer or when Stripe fails (I15)", async () => {
        expect(
          okOutput(await call("internal.billing.invoices", "member")),
        ).toEqual([]);
        expect(stripeArgs("invoices.list")).toEqual([]);

        await setOrganization({ stripeId: CUSTOMER });
        stripeFake.responses["invoices.list"] = {
          data: [
            {
              id: "in_1",
              amount_paid: 2900,
              created: 1735689600,
              invoice_pdf: "https://invoices.stripe.test/in_1.pdf",
              customer_email: "billing@authz.example.test",
            },
          ],
        };
        expect(
          okOutput(await call("internal.billing.invoices", "member")),
        ).toEqual([
          {
            id: "in_1",
            total: 2900,
            createdAt: new Date("2025-01-01T00:00:00.000Z"),
            description: "Agentset subscription",
            pdfUrl: "https://invoices.stripe.test/in_1.pdf",
          },
        ]);
        expect(stripeArgs("invoices.list")).toEqual([{ customer: CUSTOMER }]);

        stripeFake.responses["invoices.list"] = stripeError("Stripe is down");
        expect(
          okOutput(await call("internal.billing.invoices", "member")),
        ).toEqual([]);
      });

      it("shows payment methods' kind and last digits only, a bank account first (I17)", async () => {
        expect(
          errorOf(await call("internal.billing.paymentMethods", "member")),
        ).toEqual({
          status: 400,
          code: "bad_request",
          message: "No Stripe customer ID",
        });

        await setOrganization({ stripeId: CUSTOMER });
        stripeFake.responses["paymentMethods.list"] = {
          data: [
            {
              id: "pm_card",
              type: "card",
              card: { brand: "visa", last4: "4242", fingerprint: "fp_card" },
              billing_details: { email: "billing@authz.example.test" },
            },
            {
              id: "pm_ach",
              type: "us_bank_account",
              us_bank_account: { last4: "6789", routing_number: "110000000" },
              billing_details: { name: "Authz Billing" },
            },
          ],
        };

        expect(
          okOutput(await call("internal.billing.paymentMethods", "member")),
        ).toEqual([
          {
            id: "pm_ach",
            type: "us_bank_account",
            card: null,
            us_bank_account: { last4: "6789" },
            link: null,
          },
          {
            id: "pm_card",
            type: "card",
            card: { brand: "visa", last4: "4242" },
            us_bank_account: null,
            link: null,
          },
        ]);
      });

      it("opens the portal to manage the subscription; Stripe's refusal is a 400 (I16)", async () => {
        expect(errorOf(await call("internal.billing.manage", "admin"))).toEqual(
          {
            status: 400,
            code: "bad_request",
            message: "No Stripe customer ID",
          },
        );

        await setOrganization({ stripeId: CUSTOMER });
        expect(okOutput(await call("internal.billing.manage", "admin"))).toBe(
          "https://billing.stripe.test/session",
        );
        expect(stripeArgs("billingPortal.sessions.create")).toEqual([
          { customer: CUSTOMER, return_url: BILLING_PAGE },
        ]);

        stripeFake.responses["billingPortal.sessions.create"] = stripeError(
          "No portal configuration",
        );
        expect(errorOf(await call("internal.billing.manage", "admin"))).toEqual(
          {
            status: 400,
            code: "bad_request",
            message: "No portal configuration",
          },
        );
      });

      it("adds a payment method in the portal or a setup Checkout (I18)", async () => {
        await setOrganization({ stripeId: CUSTOMER });

        expect(
          okOutput(
            await call("internal.billing.addPaymentMethod", "admin", {}),
          ),
        ).toBe("https://billing.stripe.test/session");
        expect(stripeArgs("billingPortal.sessions.create")).toEqual([
          {
            customer: CUSTOMER,
            return_url: BILLING_PAGE,
            flow_data: { type: "payment_method_update" },
          },
        ]);

        expect(
          okOutput(
            await call("internal.billing.addPaymentMethod", "admin", {
              method: "us_bank_account",
            }),
          ),
        ).toBe("https://checkout.stripe.test/session");
        expect(stripeArgs("checkout.sessions.create")).toEqual([
          {
            mode: "setup",
            customer: CUSTOMER,
            payment_method_types: ["us_bank_account"],
            success_url: BILLING_PAGE,
            cancel_url: BILLING_PAGE,
            metadata: { region },
          },
        ]);
      });

      it("opens the portal's cancel flow for the live subscription only (I19)", async () => {
        await setOrganization({ stripeId: CUSTOMER });

        expect(errorOf(await call("internal.billing.cancel", "owner"))).toEqual(
          {
            status: 400,
            code: "bad_request",
            message: "No active subscription",
          },
        );
        expect(stripeArgs("billingPortal.sessions.create")).toEqual([]);

        stripeFake.responses["subscriptions.list"] = {
          data: [{ id: "sub_live" }],
        };
        expect(okOutput(await call("internal.billing.cancel", "owner"))).toBe(
          "https://billing.stripe.test/session",
        );
        expect(stripeArgs("billingPortal.sessions.create")).toEqual([
          {
            customer: CUSTOMER,
            return_url: BILLING_PAGE,
            flow_data: {
              type: "subscription_cancel",
              subscription_cancel: { subscription: "sub_live" },
            },
          },
        ]);
      });
    });

    describe("webhooks", () => {
      const OTHER_HOOK = "authzotherhook";
      const FILTERED_HOOK = "authzfiltered";

      const seedWebhooks = async () => {
        await seed.webhook({
          id: FILTERED_HOOK,
          organizationId: WORLD.org,
          url: "https://hooks.example.test/filtered",
          triggers: ["document.ready"],
          createdAt: new Date(Date.UTC(2025, 1, 1)),
        });
        await seed.namespaceWebhook({
          webhookId: FILTERED_HOOK,
          namespaceId: WORLD.namespace,
        });
        await seed.webhook({ id: OTHER_HOOK, organizationId: WORLD.otherOrg });
      };

      it("lists the organization's webhooks newest first, prefixed namespace ids, no secret (I24)", async () => {
        await seedWebhooks();

        const webhooks = okOutput<Record<string, unknown>[]>(
          await call("internal.webhooks.list", "owner"),
        );

        expect(webhooks).toEqual([
          {
            id: FILTERED_HOOK,
            name: expect.any(String),
            url: "https://hooks.example.test/filtered",
            triggers: ["document.ready"],
            disabledAt: null,
            namespaceIds: [`ns_${WORLD.namespace}`],
          },
          expect.objectContaining({ id: WORLD.webhook, namespaceIds: [] }),
        ]);
        for (const webhook of webhooks) {
          expect(webhook).not.toHaveProperty("secret");
        }
      });

      it("shows a webhook's secret to admins only, and no other organization's webhook (I25)", async () => {
        await seedWebhooks();
        const get = (user: UserAlias, webhookId: string) =>
          call("internal.webhooks.get", user, { webhookId });

        expect(okOutput(await get("admin", WORLD.webhook))).toEqual(
          expect.objectContaining({
            id: WORLD.webhook,
            secret: WEBHOOK_SECRET,
            consecutiveFailures: 0,
            lastFailedAt: null,
            createdAt: expect.any(Date),
          }),
        );
        expect(okOutput(await get("member", WORLD.webhook))).toEqual(
          expect.objectContaining({ id: WORLD.webhook, secret: null }),
        );
        expect(okOutput(await get("member", FILTERED_HOOK))).toEqual(
          expect.objectContaining({ namespaceIds: [`ns_${WORLD.namespace}`] }),
        );
        expect(errorOf(await get("owner", OTHER_HOOK))).toEqual({
          status: 404,
          code: "not_found",
          message: "Webhook not found",
        });
      });

      it("lists deliveries where logs are on, none in the EU (I26)", async () => {
        const delivery = {
          event_id: "evt_1",
          webhook_id: WORLD.webhook,
          task_id: "run_1",
          event: "document.ready",
          url: "https://hooks.example.test/1",
          http_status: 200,
          request_body: "{}",
          response_body: "ok",
          timestamp: "2025-01-01 00:00:00",
        };
        tinybirdFake.pipes.set("get_webhook_events", [delivery]);

        expect(
          okOutput(
            await call("internal.webhooks.events", "member", {
              webhookId: WORLD.webhook,
            }),
          ),
        ).toEqual(region === "us" ? [delivery] : []);
      });

      it("creates a webhook with raw namespace ids stored, prefixed ones returned (I27)", async () => {
        const created = okOutput<{ id: string; secret: string }>(
          await call("internal.webhooks.create", "admin", {
            name: "Created",
            url: "https://hooks.example.test/created",
            triggers: ["document.ready", "ingest_job.ready"],
            namespaceIds: [`ns_${WORLD.namespace}`],
          }),
        );

        expect(created).toEqual({
          id: expect.stringMatching(/^wh_/),
          name: "Created",
          url: "https://hooks.example.test/created",
          triggers: ["document.ready", "ingest_job.ready"],
          disabledAt: null,
          namespaceIds: [`ns_${WORLD.namespace}`],
          secret: expect.stringMatching(/^whsec_/),
        });
        expect(created.secret).not.toBe(WEBHOOK_SECRET);
        expect(await webhookNamespaceIds(created.id)).toEqual([
          WORLD.namespace,
        ]);
        expect((await webhookRow(created.id))?.secret).toBe(created.secret);
        expect(await webhookEnabled()).toBe(true);

        await vercelFunctionsFake.drain();
        expect(resendSink.emails).toEqual([
          expect.objectContaining({
            to: "owner@authz.example.test",
            subject: "New webhook added",
          }),
        ]);

        // a raw id works too, and a secret given is kept
        const raw = okOutput<{ id: string; secret: string }>(
          await call("internal.webhooks.create", "owner", {
            name: "Raw",
            url: "https://hooks.example.test/raw",
            secret: "whsec_given",
            triggers: ["document.ready"],
            namespaceIds: [WORLD.namespace],
          }),
        );
        expect(raw.secret).toBe("whsec_given");
        expect(await webhookNamespaceIds(raw.id)).toEqual([WORLD.namespace]);
      });

      it("rejects a taken URL, another organization's namespace and the free plan (I27)", async () => {
        const create = (input: Record<string, unknown>) =>
          call("internal.webhooks.create", "admin", {
            name: "Rejected",
            url: "https://hooks.example.test/rejected",
            triggers: ["document.ready"],
            ...input,
          });

        await seed.webhook({
          organizationId: WORLD.org,
          url: "https://hooks.example.test/taken",
        });
        expect(
          errorOf(await create({ url: "https://hooks.example.test/taken" })),
        ).toEqual({
          status: 409,
          code: "conflict",
          message: "A Webhook with this URL already exists.",
        });
        expect(
          errorOf(
            await create({ namespaceIds: [`ns_${WORLD.otherNamespace}`] }),
          ),
        ).toEqual(
          expect.objectContaining({ status: 400, code: "bad_request" }),
        );

        await setOrganization({ plan: "free" });
        expect(errorOf(await create({}))).toEqual({
          status: 403,
          code: "forbidden",
          message:
            "Webhooks are only available on the Pro plan and above. Please upgrade to use this feature.",
        });
        expect(
          (await sql(`SELECT id FROM "Webhook" WHERE name = 'Rejected'`))
            .length,
        ).toBe(0);
      });

      it("updates the fields given and stores raw namespace ids; the secret stays (I28)", async () => {
        const update = (input: Record<string, unknown>) =>
          call("internal.webhooks.update", "admin", {
            webhookId: WORLD.webhook,
            ...input,
          });

        expect(
          okOutput(
            await update({
              name: "Renamed",
              namespaceIds: [`ns_${WORLD.namespace}`],
              secret: "whsec_ignored",
            }),
          ),
        ).toEqual(
          expect.objectContaining({
            name: "Renamed",
            namespaceIds: [`ns_${WORLD.namespace}`],
            secret: WEBHOOK_SECRET,
          }),
        );
        expect(await webhookRow(WORLD.webhook)).toEqual(
          expect.objectContaining({ name: "Renamed", secret: WEBHOOK_SECRET }),
        );
        expect(await webhookNamespaceIds(WORLD.webhook)).toEqual([
          WORLD.namespace,
        ]);

        // omitted: the filter stays; []: cleared
        await update({ name: "Renamed again" });
        expect(await webhookNamespaceIds(WORLD.webhook)).toEqual([
          WORLD.namespace,
        ]);
        await update({ namespaceIds: [] });
        expect(await webhookNamespaceIds(WORLD.webhook)).toEqual([]);

        await seed.webhook({ id: OTHER_HOOK, organizationId: WORLD.otherOrg });
        expect(errorOf(await update({ webhookId: OTHER_HOOK }))).toEqual({
          status: 404,
          code: "not_found",
          message: "Webhook not found",
        });

        await setOrganization({ plan: "free" });
        expect(errorOf(await update({ name: "Free" }))).toEqual(
          expect.objectContaining({ status: 403, code: "forbidden" }),
        );
        expect((await webhookRow(WORLD.webhook))?.name).toBe("Renamed again");
      });

      it("disables and re-enables a webhook, resetting its failures (I30)", async () => {
        await sql(
          `UPDATE organization SET "webhookEnabled" = true WHERE id = $1`,
          [WORLD.org],
        );
        const toggle = () =>
          call("internal.webhooks.toggle", "admin", {
            webhookId: WORLD.webhook,
          });

        expect(okOutput(await toggle())).toEqual({
          disabledAt: expect.any(Date),
        });
        expect(await webhookEnabled()).toBe(false);

        await sql(
          `UPDATE "Webhook" SET "consecutiveFailures" = 5 WHERE id = $1`,
          [WORLD.webhook],
        );
        expect(okOutput(await toggle())).toEqual({ disabledAt: null });
        expect(await webhookRow(WORLD.webhook)).toEqual(
          expect.objectContaining({ disabledAt: null, consecutiveFailures: 0 }),
        );
        expect(await webhookEnabled()).toBe(true);
      });

      it("deletes a webhook, never another organization's (I29)", async () => {
        await seed.webhook({ id: OTHER_HOOK, organizationId: WORLD.otherOrg });
        const remove = (webhookId: string) =>
          call("internal.webhooks.delete", "owner", { webhookId });

        expect(errorOf(await remove(OTHER_HOOK))).toEqual(
          expect.objectContaining({ status: 404, code: "not_found" }),
        );
        expect(await webhookRow(OTHER_HOOK)).toBeDefined();

        expect(okOutput(await remove(WORLD.webhook))).toEqual({
          success: true,
        });
        expect(await webhookRow(WORLD.webhook)).toBeUndefined();
        expect(await webhookEnabled()).toBe(false);
      });

      it("queues a sample event to the webhook (I31)", async () => {
        expect(
          okOutput(
            await call("internal.webhooks.sendTest", "admin", {
              webhookId: WORLD.webhook,
              trigger: "ingest_job.ready",
            }),
          ),
        ).toEqual({ success: true });

        expect(triggerRecorder.runs).toEqual([
          expect.objectContaining({
            taskId: "send-webhook",
            payload: expect.objectContaining({ webhookId: WORLD.webhook }),
          }),
        ]);
        if (region === "us") {
          expect(triggerRecorder.runs[0]?.payload).toEqual(
            expect.objectContaining({
              event: "ingest_job.ready",
              payload: expect.objectContaining({ event: "ingest_job.ready" }),
            }),
          );
        }
      });

      it("replaces the signing secret (I32)", async () => {
        const { secret } = okOutput<{ secret: string }>(
          await call("internal.webhooks.regenerateSecret", "admin", {
            webhookId: WORLD.webhook,
          }),
        );

        expect(secret).toMatch(/^whsec_/);
        expect(secret).not.toBe(WEBHOOK_SECRET);
        expect((await webhookRow(WORLD.webhook))?.secret).toBe(secret);
      });
    });
  });
}
