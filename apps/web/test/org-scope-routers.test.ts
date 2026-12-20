import { afterEach, describe, expect, it, vi } from "vitest";

import { createFakeRedis } from "@agentset/test-utils/fakes";

import { mockWebEnv } from "./helpers/env";

type Role = "owner" | "admin" | "member";
type MemberFilter = { userId: string; role?: { in: string[] } };

const ORG_ID = "org_1";
const USER_ID = "user_1";

const WEBHOOK = {
  id: "wh_1",
  name: "Webhook",
  url: "https://example.com/webhook",
  secret: "whsec_test",
  triggers: ["document.ready"],
  disabledAt: null,
  namespaces: [],
};

// wh_2 belongs to another organization
const WEBHOOKS = [
  { ...WEBHOOK, organizationId: ORG_ID },
  { ...WEBHOOK, id: "wh_2", secret: "whsec_other", organizationId: "org_2" },
];

// A db where the user holds `role` in ORG_ID (or isn't a member when null).
// Membership filters are evaluated like Prisma would.
const createDb = (role: Role | null) => {
  const matches = (filter: MemberFilter) =>
    role !== null &&
    filter.userId === USER_ID &&
    (!filter.role || filter.role.in.includes(role));

  return {
    member: {
      findFirst: vi.fn(
        ({ where }: { where: { userId: string; organizationId: string } }) =>
          Promise.resolve(
            role && where.userId === USER_ID && where.organizationId === ORG_ID
              ? { id: "mem_1", role, organizationId: ORG_ID }
              : null,
          ),
      ),
    },
    organization: {
      findUnique: vi.fn(
        ({
          where,
        }: {
          where: { id: string; members: { some: MemberFilter } };
        }) =>
          Promise.resolve(
            where.id === ORG_ID && matches(where.members.some)
              ? { id: ORG_ID, slug: "acme", stripeId: "cus_1" }
              : null,
          ),
      ),
    },
    webhook: {
      findUnique: vi.fn(
        ({ where }: { where: { id: string; organizationId: string } }) => {
          const webhook = WEBHOOKS.find(
            (w) =>
              w.id === where.id && w.organizationId === where.organizationId,
          );
          return Promise.resolve(
            webhook
              ? {
                  ...webhook,
                  consecutiveFailures: 0,
                  lastFailedAt: null,
                  createdAt: new Date(0),
                }
              : null,
          );
        },
      ),
    },
  };
};

const mockModules = () => {
  mockWebEnv(() => ({ env: { NODE_ENV: "development" } }));
  vi.doMock("@/lib/auth", () => ({ auth: {} }));
  vi.doMock("@agentset/db/client", () => ({ db: {} }));
  vi.doMock("@agentset/api/redis", () => ({ redis: createFakeRedis() }));
  vi.doMock("@/lib/utils", () => ({ getBaseUrl: () => "https://app.test" }));

  const stripe = {
    prices: {
      list: vi.fn(() => Promise.resolve({ data: [{ id: "price_pro" }] })),
    },
    subscriptions: {
      list: vi.fn(() => Promise.resolve({ data: [{ id: "sub_1" }] })),
    },
    billingPortal: {
      sessions: {
        create: vi.fn(() =>
          Promise.resolve({ url: "https://billing.stripe.com/p/session" }),
        ),
      },
    },
    checkout: {
      sessions: {
        create: vi.fn(() =>
          Promise.resolve({ id: "cs_1", url: "https://checkout.stripe.com" }),
        ),
      },
    },
    invoices: { list: vi.fn(() => Promise.resolve({ data: [] })) },
  };
  vi.doMock("@agentset/stripe", () => ({ stripe }));
  vi.doMock("@agentset/stripe/plans", () => ({
    getStripeEnvironment: () => "test",
    isFreePlan: () => false,
    isProPlan: () => false,
    PRO_PLAN_METERED: {},
  }));

  vi.doMock("@agentset/api/webhook/get-webhooks", () => ({
    getWebhooks: vi.fn(() => Promise.resolve([WEBHOOK])),
  }));
  vi.doMock("@agentset/api/webhook/create-webhook", () => ({
    createWebhook: vi.fn(),
  }));
  vi.doMock("@agentset/api/webhook/update-webhook", () => ({
    toggleWebhooksForOrganization: vi.fn(),
  }));
  vi.doMock("@agentset/api/webhook/validate-webhook", () => ({
    validateWebhook: vi.fn(),
  }));
  vi.doMock("@agentset/webhooks/server", () => ({ webhookCache: {} }));
  vi.doMock("@agentset/tinybird", () => ({
    getWebhookEvents: vi.fn(),
    isTinybirdEnabled: false,
  }));
  vi.doMock("@agentset/jobs", () => ({
    triggerSendWebhook: vi.fn(),
    triggerSeedDemoNamespace: vi.fn(),
  }));
  vi.doMock("@agentset/demo", () => ({ getDemoTemplate: vi.fn() }));
  vi.doMock("@agentset/api/services/namespaces/delete", () => ({
    deleteNamespace: vi.fn(),
  }));
  vi.doMock("@agentset/api/services/namespaces/validate", () => ({
    validateEmbeddingModel: vi.fn(),
    validateVectorStoreConfig: vi.fn(),
  }));

  return { stripe };
};

const MOCKED_MODULES = [
  "@/env.client",
  "@/env.server",
  "@/lib/auth",
  "@agentset/db/client",
  "@agentset/api/redis",
  "@/lib/utils",
  "@agentset/stripe",
  "@agentset/stripe/plans",
  "@agentset/api/webhook/get-webhooks",
  "@agentset/api/webhook/create-webhook",
  "@agentset/api/webhook/update-webhook",
  "@agentset/api/webhook/validate-webhook",
  "@agentset/webhooks/server",
  "@agentset/tinybird",
  "@agentset/jobs",
  "@agentset/demo",
  "@agentset/api/services/namespaces/delete",
  "@agentset/api/services/namespaces/validate",
];

const load = async (role: Role | null) => {
  vi.resetModules();
  const { stripe } = mockModules();
  const db = createDb(role);

  const { createCallerFactory, createTRPCRouter } =
    await import("@/server/api/trpc");
  const router = createTRPCRouter({
    billing: (await import("@/server/api/routers/billing")).billingRouter,
    webhook: (await import("@/server/api/routers/webhooks")).webhooksRouter,
  });
  const caller = createCallerFactory(router)({
    db,
    session: { user: { id: USER_ID, email: "user@example.com" } },
    headers: new Headers(),
  } as never);

  return { caller, db, stripe };
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const path of MOCKED_MODULES) vi.doUnmock(path);
});

const ADMIN_ROLES: Role[] = ["admin", "owner"];
const ROLES: Role[] = [...ADMIN_ROLES, "member"];

describe("webhook.list", () => {
  it.each<Role>(["member", "admin", "owner"])(
    "leaves the signing secret out for role %s",
    async (role) => {
      const { caller } = await load(role);

      const webhooks = await caller.webhook.list({ organizationId: ORG_ID });

      expect(webhooks).toHaveLength(1);
      expect(webhooks[0]).toMatchObject({ id: "wh_1", name: "Webhook" });
      expect(webhooks[0]).not.toHaveProperty("secret");
    },
  );

  it("rejects users outside the organization", async () => {
    const { caller } = await load(null);

    await expect(
      caller.webhook.list({ organizationId: ORG_ID }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("webhook.get", () => {
  it.each(ADMIN_ROLES)("returns the signing secret to an %s", async (role) => {
    const { caller } = await load(role);

    const webhook = await caller.webhook.get({
      organizationId: ORG_ID,
      webhookId: "wh_1",
    });

    expect(webhook.secret).toBe("whsec_test");
  });

  it("returns a null signing secret to members", async () => {
    const { caller } = await load("member");

    const webhook = await caller.webhook.get({
      organizationId: ORG_ID,
      webhookId: "wh_1",
    });

    expect(webhook).toMatchObject({ id: "wh_1", secret: null });
  });

  it("rejects users outside the organization", async () => {
    const { caller } = await load(null);

    await expect(
      caller.webhook.get({ organizationId: ORG_ID, webhookId: "wh_1" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });

  it.each(ROLES)(
    "returns NOT_FOUND to an %s for another organization's webhook",
    async (role) => {
      const { caller, db } = await load(role);

      await expect(
        caller.webhook.get({ organizationId: ORG_ID, webhookId: "wh_2" }),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
      expect(db.webhook.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "wh_2", organizationId: ORG_ID },
        }),
      );
    },
  );
});

describe("billing", () => {
  type Caller = Awaited<ReturnType<typeof load>>["caller"];
  const mutations = {
    upgrade: (caller: Caller) =>
      caller.billing.upgrade({
        orgId: ORG_ID,
        plan: "pro",
        period: "monthly",
        baseUrl: "https://app.test/acme/billing/upgrade",
      }),
    manage: (caller: Caller) => caller.billing.manage({ orgId: ORG_ID }),
    addPaymentMethod: (caller: Caller) =>
      caller.billing.addPaymentMethod({ orgId: ORG_ID }),
    cancel: (caller: Caller) => caller.billing.cancel({ orgId: ORG_ID }),
  };

  it.each(Object.keys(mutations) as (keyof typeof mutations)[])(
    "allows admins and owners to %s",
    async (name) => {
      for (const role of ADMIN_ROLES) {
        const { caller } = await load(role);
        await expect(mutations[name](caller)).resolves.toBeDefined();
      }
    },
  );

  it.each(Object.keys(mutations) as (keyof typeof mutations)[])(
    "rejects members on %s",
    async (name) => {
      const { caller, stripe } = await load("member");

      await expect(mutations[name](caller)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
      expect(stripe.billingPortal.sessions.create).not.toHaveBeenCalled();
      expect(stripe.checkout.sessions.create).not.toHaveBeenCalled();
    },
  );

  it("lets members list invoices", async () => {
    const { caller } = await load("member");

    await expect(caller.billing.invoices({ orgId: ORG_ID })).resolves.toEqual(
      [],
    );
  });

  describe("upgrade return url", () => {
    const upgrade = async (baseUrl: string, activeSubscription: boolean) => {
      const { caller, stripe } = await load("owner");
      if (!activeSubscription) {
        stripe.subscriptions.list.mockResolvedValueOnce({ data: [] });
      }

      await caller.billing.upgrade({
        orgId: ORG_ID,
        plan: "pro",
        period: "monthly",
        baseUrl,
      });

      return stripe;
    };

    it("keeps app urls", async () => {
      const stripe = await upgrade("https://app.test/acme/billing?x=1", true);

      expect(stripe.billingPortal.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          return_url: "https://app.test/acme/billing?x=1",
        }),
      );
    });

    it.each([
      "https://example.com/acme/billing",
      "https://app.test.example.com/acme",
      "javascript:alert(1)",
      "/acme/billing",
      "not a url",
    ])("uses the billing page instead of %s", async (baseUrl) => {
      const portal = await upgrade(baseUrl, true);
      expect(portal.billingPortal.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          return_url: "https://app.test/acme/billing",
        }),
      );

      const checkout = await upgrade(baseUrl, false);
      expect(checkout.checkout.sessions.create).toHaveBeenCalledWith(
        expect.objectContaining({
          cancel_url: "https://app.test/acme/billing",
        }),
      );
    });
  });
});
