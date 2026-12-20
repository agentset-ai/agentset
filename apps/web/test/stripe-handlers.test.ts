/**
 * The Stripe webhook handlers' writes, through the billing event services
 * (packages/api services/billing/stripe-events.ts, on Postgres in its
 * integration tests): which ones each event makes, in which order.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const MOCKED = [
  "@/lib/constants",
  "@agentset/api/log",
  "@agentset/api/services/billing/stripe-events",
  "@agentset/api/services/organizations/cache",
  "@agentset/emails",
  "@agentset/jobs",
  "@agentset/stripe",
  "@agentset/stripe/plans",
  "@agentset/webhooks/server",
];

const ORGANIZATION = {
  id: "org_1",
  name: "Acme",
  slug: "acme",
  plan: "pro",
  paymentFailedAt: null as Date | null,
  members: [{ user: { name: "Owner", email: "owner@example.com" } }],
};

const PLANS = {
  price_pro: { name: "Pro", features: [] },
  price_free: { name: "Free", features: [] },
} as Record<string, { name: string; features: string[] }>;

const item = (priceId: string) => ({
  price: { id: priceId, recurring: { usage_type: "licensed" } },
});

const load = async ({
  organization = ORGANIZATION,
  activeSubscriptions = [],
}: {
  organization?: typeof ORGANIZATION | null;
  activeSubscriptions?: { items: { data: object[] } }[];
} = {}) => {
  vi.resetModules();

  // the order of writes, cache expiries and invalidations
  const calls: string[] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push(`${name} ${JSON.stringify(args)}`);
      return Promise.resolve();
    };

  const events = {
    findCustomerOrganization: vi.fn((_stripeId: string, _who: string) =>
      Promise.resolve(organization),
    ),
    findCustomerPlan: vi.fn((_stripeId: string) =>
      Promise.resolve(
        organization && { id: organization.id, plan: organization.plan },
      ),
    ),
    setOrganizationPlan: vi.fn(record("setOrganizationPlan")),
    downgradeOrganization: vi.fn(record("downgradeOrganization")),
    disableOrganizationWebhooks: vi.fn(record("disableOrganizationWebhooks")),
    setPaymentFailedAt: vi.fn(record("setPaymentFailedAt")),
  };
  const sendEmail = vi.fn((_: { email: string; subject: string }) =>
    Promise.resolve(),
  );
  const triggerMeterOrgDocuments = vi.fn(() => Promise.resolve());

  vi.doMock("@/lib/constants", () => ({ APP_DOMAIN: "https://app.test" }));
  vi.doMock("@agentset/api/log", () => ({
    log: vi.fn(() => Promise.resolve()),
  }));
  vi.doMock("@agentset/api/services/billing/stripe-events", () => events);
  vi.doMock("@agentset/api/services/organizations/cache", () => ({
    expireOrganizationCache: vi.fn(record("expireOrganizationCache")),
  }));
  vi.doMock("@agentset/emails", () => ({
    sendEmail,
    FailedPayment: () => null,
  }));
  vi.doMock("@agentset/jobs", () => ({ triggerMeterOrgDocuments }));
  vi.doMock("@agentset/stripe", () => ({
    stripe: {
      subscriptions: {
        list: vi.fn(() => Promise.resolve({ data: activeSubscriptions })),
      },
    },
    parseEnterprisePlanMetadata: vi.fn(() => Promise.resolve(null)),
    planToOrganizationFields: (plan: { name: string }) => ({
      plan: plan.name.toLowerCase(),
    }),
  }));
  vi.doMock("@agentset/stripe/plans", () => ({
    FREE_PLAN: PLANS.price_free,
    getPlanFromPriceId: (priceId: string) => PLANS[priceId],
    isFreePlan: (plan: string) => plan === "free",
  }));
  vi.doMock("@agentset/webhooks/server", () => ({
    webhookCache: { invalidateOrg: vi.fn(record("invalidateOrg")) },
  }));

  return {
    calls,
    events,
    sendEmail,
    triggerMeterOrgDocuments,
    utils: await import("@/lib/stripe-webhook/utils"),
    deleted: await import("@/lib/stripe-webhook/customer-subscription-deleted"),
    failed: await import("@/lib/stripe-webhook/invoice-payment-failed"),
    succeeded: await import("@/lib/stripe-webhook/invoice-payment-succeeded"),
  };
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const path of MOCKED) vi.doUnmock(path);
});

describe("a changed plan", () => {
  const update = async (
    organization: Pick<typeof ORGANIZATION, "id" | "plan" | "paymentFailedAt">,
    priceId: string,
  ) => {
    const loaded = await load();
    await loaded.utils.updateOrganizationPlan({
      event: "customer.subscription.updated",
      organization,
      items: [item(priceId)] as never,
    });
    return loaded;
  };

  it("stores the new plan, then expires the organization's cache", async () => {
    const { calls } = await update(
      { id: "org_1", plan: "free", paymentFailedAt: null },
      "price_pro",
    );

    expect(calls).toEqual([
      'setOrganizationPlan [{"organizationId":"org_1","plan":{"plan":"pro"},"disableWebhooks":false}]',
      'expireOrganizationCache ["org_1"]',
    ]);
  });

  it("turns the webhooks off on the free plan", async () => {
    const { calls } = await update(
      { id: "org_1", plan: "pro", paymentFailedAt: null },
      "price_free",
    );

    expect(calls).toEqual([
      'setOrganizationPlan [{"organizationId":"org_1","plan":{"plan":"free"},"disableWebhooks":true}]',
      'expireOrganizationCache ["org_1"]',
      'disableOrganizationWebhooks ["org_1"]',
      'invalidateOrg ["org_1"]',
    ]);
  });

  it("only clears a failed payment when the plan stays", async () => {
    const failed = await update(
      { id: "org_1", plan: "pro", paymentFailedAt: new Date() },
      "price_pro",
    );
    expect(failed.calls).toEqual(['setPaymentFailedAt ["org_1",null]']);

    const paid = await update(
      { id: "org_1", plan: "pro", paymentFailedAt: null },
      "price_pro",
    );
    expect(paid.calls).toEqual([]);
  });
});

describe("customer.subscription.deleted", () => {
  const deletion = {
    id: "evt_1",
    type: "customer.subscription.deleted",
    data: { object: { customer: "cus_1" } },
  } as never;

  it("downgrades to free and disables the webhooks, then expires the cache", async () => {
    const { calls, events, deleted } = await load();

    await deleted.customerSubscriptionDeleted(deletion);

    expect(events.findCustomerOrganization).toHaveBeenCalledWith(
      "cus_1",
      "owners-and-admins",
    );
    expect(calls.slice(0, 3)).toEqual([
      'downgradeOrganization [{"organizationId":"org_1","plan":{"plan":"free"}}]',
      'disableOrganizationWebhooks ["org_1"]',
      'invalidateOrg ["org_1"]',
    ]);
    expect(calls.at(-1)).toBe('expireOrganizationCache ["org_1"]');
  });

  it("moves to the customer's other active subscription instead", async () => {
    const { calls, deleted } = await load({
      activeSubscriptions: [{ items: { data: [item("price_pro")] } }],
      organization: { ...ORGANIZATION, plan: "free" },
    });

    await deleted.customerSubscriptionDeleted(deletion);

    expect(calls[0]).toMatch(/^setOrganizationPlan .*"plan":"pro"/);
    expect(calls.join()).not.toContain("downgradeOrganization");
  });

  it("writes nothing for a customer of the other region", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { calls, deleted } = await load({ organization: null });

    await deleted.customerSubscriptionDeleted(deletion);

    expect(calls).toEqual([]);
  });
});

describe("invoices", () => {
  it("marks a failed payment and emails the owners", async () => {
    const { calls, events, failed, sendEmail } = await load();

    await failed.invoicePaymentFailed({
      data: {
        object: { customer: "cus_1", attempt_count: 2, amount_due: 900 },
      },
    } as never);

    expect(events.findCustomerOrganization).toHaveBeenCalledWith(
      "cus_1",
      "owners",
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^setPaymentFailedAt \["org_1","/);
    expect(sendEmail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        email: "owner@example.com",
        subject: "2nd notice: Your payment for Agentset.ai failed",
      }),
    );
  });

  it("meters a paid plan's renewal only", async () => {
    const renewal = {
      data: {
        object: { billing_reason: "subscription_cycle", customer: "cus_1" },
      },
    } as never;

    const paid = await load();
    await paid.succeeded.invoicePaymentSucceeded(renewal);
    expect(paid.events.findCustomerPlan).toHaveBeenCalledWith("cus_1");
    expect(paid.triggerMeterOrgDocuments).toHaveBeenCalledWith({
      organizationId: "org_1",
    });

    const free = await load({
      organization: { ...ORGANIZATION, plan: "free" },
    });
    await free.succeeded.invoicePaymentSucceeded(renewal);
    expect(free.triggerMeterOrgDocuments).not.toHaveBeenCalled();
  });
});
