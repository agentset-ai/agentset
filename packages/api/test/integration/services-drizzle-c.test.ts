/**
 * L4-09: what the raw routes, the Stripe webhook handlers and better-auth's
 * session hook read and write, on Drizzle against the slot's Postgres (P4
 * port checklist): the visitor hosting lookup (columns, NULL lists, no
 * hosting), the playground usage's nested write in one transaction, the
 * newest organization at sign-in, and the Stripe event writes: only the
 * target organization's rows change, a missing organization is a
 * NotFoundError (R8), updateMany ports match no row quietly. CI runs it in
 * UTC and in Africa/Cairo (R7, R10).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createSeeder,
  flushWorkerRedis,
  getTestPool,
  seedDate,
  truncateAll,
} from "@agentset/test-utils";
import {
  installFakes,
  resetFakes,
  vercelFunctionsFake,
} from "@agentset/test-utils/fakes";
import { importForRegion } from "@agentset/test-utils/region";

const load = () =>
  importForRegion(
    "us",
    async () => {
      installFakes();
      const modules = await Promise.all([
        import("../../src/hosting/visitor"),
        import("../../src/usage"),
        import("../../src/services/organizations/newest"),
        import("../../src/services/billing/stripe-events"),
      ]);
      const drizzle = await import("@agentset/db/drizzle");
      return {
        ...(Object.assign({}, ...modules) as UnionToIntersection<
          (typeof modules)[number]
        >),
        NotFoundError: drizzle.NotFoundError,
      };
    },
    { env: "harness" },
  );

type UnionToIntersection<U> = (
  U extends unknown ? (k: U) => void : never
) extends (k: infer I) => void
  ? I
  : never;

const sql = async <T extends object>(text: string, values: unknown[] = []) =>
  (await getTestPool().query<T>(text, values)).rows;

/** Every row of a table as text (timestamps unaffected by the process zone). */
const snapshot = async (table: string) =>
  Object.fromEntries(
    (
      await sql<{ id: string; row: unknown }>(
        `SELECT id, to_jsonb(t)::text AS row FROM "${table}" t ORDER BY id`,
      )
    ).map(({ id, row }) => [id, row]),
  );

/** Ids whose row changed, appeared or went between two snapshots. */
const changedIds = (
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) =>
  [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((id) => before[id] !== after[id])
    .sort();

const ORG = "orgc";
const ORG2 = "orgc2";
const OTHER_ORG = "orgcother";
const OWNER = "userc";
const ADMIN = "usercadmin";
const MEMBER = "usercmember";
const OTHER_USER = "usercother";
const NS = "nsc";
const NS_NO_HOSTING = "nsc2";
const OTHER_NS = "nscother";
const HOSTING = "hostingc";
const OTHER_HOSTING = "hostingcother";
const DOMAIN = "docs.c.example.test";
const STRIPE_ID = "cus_orgc";
const OTHER_STRIPE_ID = "cus_other";
const PRO = {
  plan: "pro",
  pagesLimit: 10_000,
  searchLimit: 100_000,
  apiRatelimit: 600,
};

/**
 * ORG (a Stripe customer, owner + admin + member, a hosting with a custom
 * domain, webhooks) and ORG2, both of OWNER (ORG2 newer); OTHER_ORG of
 * OTHER_USER with its own hosting, webhook and Stripe customer.
 */
const seedWorld = async () => {
  const seed = createSeeder();
  await seed.organization({
    id: ORG,
    slug: "orgc",
    name: "Org C",
    stripeId: STRIPE_ID,
    plan: "free",
    createdAt: seedDate(1),
  });
  await seed.organization({ id: ORG2, slug: "orgc2", createdAt: seedDate(2) });
  await seed.organization({
    id: OTHER_ORG,
    slug: "orgcother",
    stripeId: OTHER_STRIPE_ID,
    createdAt: seedDate(3),
  });
  await seed.user({ id: OWNER, name: "Owner", email: "owner@c.example.test" });
  await seed.user({ id: ADMIN, name: "Admin", email: "admin@c.example.test" });
  await seed.user({ id: MEMBER, email: "member@c.example.test" });
  await seed.user({ id: OTHER_USER, email: "other@c.example.test" });
  await seed.member({
    id: "mc1",
    organizationId: ORG,
    userId: OWNER,
    role: "owner",
  });
  await seed.member({
    id: "mc2",
    organizationId: ORG,
    userId: ADMIN,
    role: "admin",
  });
  await seed.member({
    id: "mc3",
    organizationId: ORG,
    userId: MEMBER,
    role: "member",
  });
  await seed.member({
    id: "mc4",
    organizationId: ORG2,
    userId: OWNER,
    role: "owner",
  });
  await seed.member({
    id: "mc5",
    organizationId: OTHER_ORG,
    userId: OTHER_USER,
    role: "owner",
  });
  await seed.namespace({
    id: NS,
    organizationId: ORG,
    slug: "docs",
    vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
    embeddingConfig: {
      provider: "MANAGED_OPENAI",
      model: "text-embedding-3-large",
    },
  });
  await seed.namespace({
    id: NS_NO_HOSTING,
    organizationId: ORG,
    slug: "more",
  });
  await seed.namespace({ id: OTHER_NS, organizationId: OTHER_ORG });
  await seed.hosting({
    id: HOSTING,
    namespaceId: NS,
    slug: "docs-c",
    systemPrompt: "Answer briefly.",
    allowedEmails: null,
    allowedEmailDomains: ["c.example.test"],
    rerankConfig: { model: "cohere:rerank-v3.5", limit: 5 },
    topK: 20,
  });
  await seed.hosting({
    id: OTHER_HOSTING,
    namespaceId: OTHER_NS,
    slug: "other-c",
  });
  await seed.domain({ id: "domc", hostingId: HOSTING, slug: DOMAIN });
  await seed.webhook({ id: "wh_c1", organizationId: ORG });
  await seed.webhook({
    id: "wh_c2",
    organizationId: ORG,
    disabledAt: seedDate(5),
  });
  await seed.webhook({ id: "wh_cother", organizationId: OTHER_ORG });
};

let svc: Awaited<ReturnType<typeof load>>;

beforeAll(async () => {
  svc = await load();
});

afterAll(async () => {
  await vercelFunctionsFake.drain();
});

beforeEach(async () => {
  await vercelFunctionsFake.drain();
  await truncateAll();
  await flushWorkerRedis();
  resetFakes();
  await seedWorld();
});

describe("the visitor hosting lookup", () => {
  it("reads the hosting's chat and search fields, a NULL list as []", async () => {
    expect(await svc.findHostingForVisitor(NS)).toEqual({
      id: HOSTING,
      systemPrompt: "Answer briefly.",
      searchEnabled: true,
      rerankConfig: { model: "cohere:rerank-v3.5", limit: 5 },
      llmConfig: null,
      topK: 20,
      protected: true,
      allowedEmails: [],
      allowedEmailDomains: ["c.example.test"],
      domain: { slug: DOMAIN },
      namespace: {
        id: NS,
        vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
        embeddingConfig: {
          provider: "MANAGED_OPENAI",
          model: "text-embedding-3-large",
        },
        organization: { plan: "free", searchUsage: 0, searchLimit: 10000 },
      },
    });
  });

  it("gives a hosting without a custom domain a null domain", async () => {
    const hosting = await svc.findHostingForVisitor(OTHER_NS);
    expect(hosting).toMatchObject({ id: OTHER_HOSTING, domain: null });
  });

  it("returns null for a namespace without a hosting, or none", async () => {
    expect(await svc.findHostingForVisitor(NS_NO_HOSTING)).toBeNull();
    expect(await svc.findHostingForVisitor("missing")).toBeNull();
  });
});

describe("playground usage", () => {
  const usage = async () =>
    (
      await sql<{ runs: number; searches: number }>(
        `SELECT n."totalPlaygroundUsage" AS runs, o."searchUsage" AS searches
         FROM namespace n JOIN organization o ON o.id = n."organizationId"
         WHERE n.id = $1`,
        [NS],
      )
    )[0];

  it("counts one run on the namespace and the searches on its organization", async () => {
    const namespaces = await snapshot("namespace");
    const organizations = await snapshot("organization");

    svc.incrementPlaygroundUsage(NS, 3);
    await vercelFunctionsFake.drain();
    svc.incrementPlaygroundUsage(NS, 2);
    await vercelFunctionsFake.drain();

    expect(vercelFunctionsFake.rejected).toEqual([]);
    expect(await usage()).toEqual({ runs: 2, searches: 5 });
    expect(changedIds(namespaces, await snapshot("namespace"))).toEqual([NS]);
    expect(changedIds(organizations, await snapshot("organization"))).toEqual([
      ORG,
    ]);
    // as Prisma's update of the namespace's own column: updatedAt moves
    const [row] = await sql<{ moved: boolean }>(
      `SELECT "updatedAt" > $2::timestamp AS moved FROM namespace WHERE id = $1`,
      [NS, "2025-01-02 00:00:00"],
    );
    expect(row?.moved).toBe(true);
  });

  it("changes nothing for a missing namespace", async () => {
    const namespaces = await snapshot("namespace");
    const organizations = await snapshot("organization");

    svc.incrementPlaygroundUsage("missing", 1);
    await vercelFunctionsFake.drain();

    expect(vercelFunctionsFake.rejected).toEqual(["Namespace not found"]);
    expect(await snapshot("namespace")).toEqual(namespaces);
    expect(await snapshot("organization")).toEqual(organizations);
  });

  it("rolls the namespace's run back when the organization's count fails", async () => {
    // the next search overflows the integer column
    await sql(
      `UPDATE organization SET "searchUsage" = 2147483647 WHERE id = $1`,
      [ORG],
    );
    const namespaces = await snapshot("namespace");

    svc.incrementPlaygroundUsage(NS, 1);
    await vercelFunctionsFake.drain();

    expect(vercelFunctionsFake.rejected).toHaveLength(1);
    expect(await snapshot("namespace")).toEqual(namespaces);
    expect(await usage()).toEqual({ runs: 0, searches: 2147483647 });
  });
});

describe("the newest organization at sign-in", () => {
  it("is the user's most recently created organization", async () => {
    expect(await svc.getNewestOrganizationId(OWNER)).toBe(ORG2);
    expect(await svc.getNewestOrganizationId(ADMIN)).toBe(ORG);
    expect(await svc.getNewestOrganizationId(OTHER_USER)).toBe(OTHER_ORG);
  });

  it("is undefined for a user without organizations", async () => {
    await createSeeder().user({ id: "lonely", email: "lonely@c.example.test" });
    expect(await svc.getNewestOrganizationId("lonely")).toBeUndefined();
    expect(await svc.getNewestOrganizationId("missing")).toBeUndefined();
  });
});

describe("Stripe event reads", () => {
  it("tells whether the organization is in this database", async () => {
    expect(await svc.organizationExists(ORG)).toBe(true);
    expect(await svc.organizationExists("missing")).toBe(false);
  });

  it("finds a customer's organization with its billing contacts", async () => {
    const emails = (
      organization: { members: { user: { email: string } }[] } | null,
    ) => organization?.members.map(({ user }) => user.email).sort();

    const billing = await svc.findCustomerOrganization(
      STRIPE_ID,
      "owners-and-admins",
    );
    expect(billing).toMatchObject({
      id: ORG,
      name: "Org C",
      slug: "orgc",
      plan: "free",
      paymentFailedAt: null,
    });
    expect(emails(billing)).toEqual([
      "admin@c.example.test",
      "owner@c.example.test",
    ]);
    expect(billing?.members[0]).toEqual({
      user: { name: expect.any(String), email: expect.any(String) },
    });

    const owners = await svc.findCustomerOrganization(STRIPE_ID, "owners");
    expect(emails(owners)).toEqual(["owner@c.example.test"]);

    expect(
      await svc.findCustomerOrganization("cus_missing", "owners"),
    ).toBeNull();
  });

  it("finds a customer's plan", async () => {
    expect(await svc.findCustomerPlan(STRIPE_ID)).toEqual({
      id: ORG,
      plan: "free",
    });
    expect(await svc.findCustomerPlan("cus_missing")).toBeNull();
  });
});

describe("Stripe event writes", () => {
  const organization = async (id = ORG) =>
    (
      await sql<{
        stripeId: string | null;
        plan: string;
        pagesLimit: number;
        searchLimit: number;
        apiRatelimit: number;
        billingCycleStart: number | null;
        paymentFailed: boolean;
        webhookEnabled: boolean;
        totalPages: number;
        deletedPages: number;
      }>(
        `SELECT "stripeId", plan, "pagesLimit", "searchLimit", "apiRatelimit",
                "billingCycleStart", "paymentFailedAt" IS NOT NULL AS "paymentFailed",
                "webhookEnabled", "totalPages", "deletedPages"
         FROM organization WHERE id = $1`,
        [id],
      )
    )[0];

  it("subscribes the organization and releases the pages deleted last cycle", async () => {
    await sql(
      `UPDATE organization SET "totalPages" = 50, "deletedPages" = 20,
         "paymentFailedAt" = '2025-01-01 00:00:00' WHERE id = $1`,
      [ORG2],
    );
    const before = await snapshot("organization");

    const result = await svc.subscribeOrganization({
      organizationId: ORG2,
      stripeId: "cus_orgc2",
      plan: PRO,
    });

    expect(result).toEqual({
      slug: "orgc2",
      members: [{ user: { name: "Owner", email: "owner@c.example.test" } }],
    });
    expect(await organization(ORG2)).toEqual({
      stripeId: "cus_orgc2",
      ...PRO,
      billingCycleStart: new Date().getDate(),
      paymentFailed: false,
      webhookEnabled: false,
      totalPages: 30,
      deletedPages: 0,
    });
    expect(changedIds(before, await snapshot("organization"))).toEqual([ORG2]);
  });

  it("leaves the page counts alone when nothing was deleted", async () => {
    await sql(`UPDATE organization SET "totalPages" = 50 WHERE id = $1`, [ORG]);

    await svc.subscribeOrganization({
      organizationId: ORG,
      stripeId: STRIPE_ID,
      plan: PRO,
    });

    expect(await organization()).toMatchObject({
      totalPages: 50,
      deletedPages: 0,
    });
  });

  it("throws NotFoundError for a missing organization and changes nothing", async () => {
    const before = await snapshot("organization");

    for (const write of [
      () =>
        svc.subscribeOrganization({
          organizationId: "missing",
          stripeId: "cus_x",
          plan: PRO,
        }),
      () =>
        svc.setOrganizationPlan({
          organizationId: "missing",
          plan: PRO,
          disableWebhooks: false,
        }),
      () => svc.downgradeOrganization({ organizationId: "missing", plan: PRO }),
      () => svc.setPaymentFailedAt("missing", new Date()),
    ]) {
      await expect(write()).rejects.toBeInstanceOf(svc.NotFoundError);
    }
    expect(await snapshot("organization")).toEqual(before);
  });

  it("stores a new plan, clears a failed payment, turns webhooks off for free", async () => {
    await sql(
      `UPDATE organization SET "webhookEnabled" = true,
         "paymentFailedAt" = '2025-01-01 00:00:00' WHERE id = $1`,
      [ORG],
    );
    const before = await snapshot("organization");

    await svc.setOrganizationPlan({
      organizationId: ORG,
      plan: PRO,
      disableWebhooks: false,
    });
    expect(await organization()).toMatchObject({
      ...PRO,
      paymentFailed: false,
      webhookEnabled: true,
    });

    await svc.setOrganizationPlan({
      organizationId: ORG,
      plan: { ...PRO, plan: "free" },
      disableWebhooks: true,
    });
    expect(await organization()).toMatchObject({
      plan: "free",
      webhookEnabled: false,
    });
    expect(changedIds(before, await snapshot("organization"))).toEqual([ORG]);
  });

  it("downgrades to the free plan with webhooks off", async () => {
    await sql(
      `UPDATE organization SET plan = 'pro', "webhookEnabled" = true,
         "paymentFailedAt" = '2025-01-01 00:00:00' WHERE id = $1`,
      [ORG],
    );
    const before = await snapshot("organization");

    await svc.downgradeOrganization({
      organizationId: ORG,
      plan: {
        plan: "free",
        pagesLimit: 1000,
        searchLimit: 10000,
        apiRatelimit: 60,
      },
    });

    expect(await organization()).toMatchObject({
      plan: "free",
      pagesLimit: 1000,
      paymentFailed: false,
      webhookEnabled: false,
    });
    expect(changedIds(before, await snapshot("organization"))).toEqual([ORG]);
  });

  it("disables only the organization's webhooks, quietly when it has none", async () => {
    const before = await snapshot("Webhook");

    await svc.disableOrganizationWebhooks(ORG);

    expect(changedIds(before, await snapshot("Webhook"))).toEqual([
      "wh_c1",
      "wh_c2",
    ]);
    const rows = await sql<{ id: string; recent: boolean; touched: boolean }>(
      `SELECT id, "disabledAt" > $1::timestamp AS recent,
              "updatedAt" > $1::timestamp AS touched
       FROM "Webhook" WHERE "organizationId" = $2 ORDER BY id`,
      ["2025-01-02 00:00:00", ORG],
    );
    expect(rows).toEqual([
      { id: "wh_c1", recent: true, touched: true },
      { id: "wh_c2", recent: true, touched: true },
    ]);

    await expect(
      svc.disableOrganizationWebhooks(ORG2),
    ).resolves.toBeUndefined();
  });

  it("marks a failed payment and clears it", async () => {
    const before = await snapshot("organization");

    await svc.setPaymentFailedAt(ORG, new Date());
    expect(await organization()).toMatchObject({ paymentFailed: true });
    expect(changedIds(before, await snapshot("organization"))).toEqual([ORG]);

    await svc.setPaymentFailedAt(ORG, null);
    expect(await organization()).toMatchObject({ paymentFailed: false });
  });
});
