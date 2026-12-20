/**
 * L4-08: the hosting, domain, API key, organization, billing, webhook and
 * usage services and the hosting lookups on Drizzle, against the slot's
 * Postgres (P4 port checklist): optional filters, reads returning null
 * rather than undefined and only the columns asked for (no secrets where
 * none are needed), the nested writes' atomicity, R8 (a missing row →
 * NotFoundError → 404), Prisma's updatedAt behaviour, and writes and
 * deletes that touch only their target rows. CI runs it in UTC and in
 * Africa/Cairo (R7, R10). The procedures' behaviour over RPC:
 * dashboard-*.test.ts, billing-webhooks.test.ts.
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
  resendSink,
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
        import("../../src/hosting/resolve"),
        import("../../src/hosting/page"),
        import("../../src/hosting/default-org"),
        import("../../src/hosting/access"),
        import("../../src/services/hosting/get"),
        import("../../src/services/hosting/enable"),
        import("../../src/services/hosting/update"),
        import("../../src/services/hosting/delete"),
        import("../../src/services/hosting/member"),
        import("../../src/domains/utils"),
        import("../../src/services/domains/get"),
        import("../../src/services/domains/remove"),
        import("../../src/api-key"),
        import("../../src/services/api-key/create"),
        import("../../src/services/api-key/delete"),
        import("../../src/services/api-key/list"),
        import("../../src/services/organizations/get"),
        import("../../src/services/organizations/list"),
        import("../../src/services/organizations/members"),
        import("../../src/services/organizations/membership"),
        import("../../src/services/organizations/delete"),
        import("../../src/services/billing/organization"),
        import("../../src/services/webhooks/create"),
        import("../../src/services/webhooks/update"),
        import("../../src/services/webhooks/delete"),
        import("../../src/services/webhooks/toggle"),
        import("../../src/services/webhooks/list"),
        import("../../src/services/webhooks/secret"),
        import("../../src/services/webhooks/validate"),
        import("../../src/usage"),
      ]);
      const [errors, drizzle, client] = await Promise.all([
        import("../../src/errors"),
        import("@agentset/db/drizzle"),
        import("@agentset/db/client"),
      ]);
      return {
        ...(Object.assign({}, ...modules) as UnionToIntersection<
          (typeof modules)[number]
        >),
        errors,
        NotFoundError: drizzle.NotFoundError,
        prisma: client.db,
      };
    },
    { env: "harness" },
  );

type UnionToIntersection<U> = (
  U extends unknown ? (k: U) => void : never
) extends (k: infer I) => void
  ? I
  : never;

type Services = Awaited<ReturnType<typeof load>>;

const sql = async <T extends object>(text: string, values: unknown[] = []) =>
  (await getTestPool().query<T>(text, values)).rows;

const ORG = "orgb";
const ORG2 = "orgb2";
const OTHER_ORG = "orgbother";
const USER = "userb";
const OTHER_USER = "userbother";
const NS = "nsb";
const NS2 = "nsb2";
const OTHER_NS = "nsbother";
const HOSTING = "hostingb";
const OTHER_HOSTING = "hostingbother";
const DOMAIN = "docs.example.test";
const OTHER_DOMAIN = "other.example.test";
const KEY = "agentset_KeyOfOrgB";
const OTHER_KEY = "agentset_KeyOfOther";
const WH = "wh_orgb";
const WH2 = "wh_orgb2";
const OTHER_WH = "wh_other";

/**
 * Two organizations of USER (ORG oldest) and one of OTHER_USER, each with
 * namespaces, a hosting with a custom domain, API keys and webhooks.
 */
const seedWorld = async () => {
  const seed = createSeeder();
  await seed.organization({
    id: ORG,
    slug: "orgb",
    name: "Org B",
    createdAt: seedDate(1),
  });
  await seed.organization({ id: ORG2, slug: "orgb2", createdAt: seedDate(2) });
  await seed.organization({ id: OTHER_ORG, slug: "orgbother" });
  await seed.user({ id: USER, email: "owner@b.example.test" });
  await seed.user({ id: OTHER_USER, email: "other@b.example.test" });
  await seed.member({ id: "mb1", organizationId: ORG, userId: USER });
  await seed.member({
    id: "mb2",
    organizationId: ORG2,
    userId: USER,
    role: "admin",
  });
  await seed.member({
    id: "mb3",
    organizationId: OTHER_ORG,
    userId: OTHER_USER,
  });
  await seed.namespace({
    id: NS,
    organizationId: ORG,
    slug: "docs",
    name: "Docs",
  });
  await seed.namespace({
    id: NS2,
    organizationId: ORG,
    slug: "more",
    name: "More",
  });
  await seed.namespace({ id: OTHER_NS, organizationId: OTHER_ORG });
  await seed.hosting({
    id: HOSTING,
    namespaceId: NS,
    slug: "docs-hosted",
    allowedEmails: null,
    allowedEmailDomains: ["b.example.test"],
    rerankConfig: { model: "cohere:rerank-v4.0-fast" },
  });
  await seed.hosting({
    id: OTHER_HOSTING,
    namespaceId: OTHER_NS,
    slug: "other-hosted",
  });
  await seed.domain({ id: "domb", hostingId: HOSTING, slug: DOMAIN });
  await seed.domain({
    id: "dombother",
    hostingId: OTHER_HOSTING,
    slug: OTHER_DOMAIN,
  });
  await seed.organizationApiKey({
    id: "keyb",
    key: KEY,
    organizationId: ORG,
    label: "Default API Key",
  });
  await seed.organizationApiKey({ id: "keyb2", organizationId: ORG });
  await seed.organizationApiKey({
    id: "keybother",
    key: OTHER_KEY,
    organizationId: OTHER_ORG,
    label: "Default API Key",
  });
  await seed.webhook({
    id: WH,
    organizationId: ORG,
    url: "https://hooks.example.test/b",
    triggers: ["document.ready"],
  });
  await seed.webhook({ id: WH2, organizationId: ORG });
  await seed.webhook({ id: OTHER_WH, organizationId: OTHER_ORG });
  await seed.namespaceWebhook({ id: "nwb", namespaceId: NS, webhookId: WH });
  await seed.namespaceWebhook({
    id: "nwbother",
    namespaceId: OTHER_NS,
    webhookId: OTHER_WH,
  });
};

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

/** Every webhook's namespace links as `webhookId:namespaceId`, sorted. */
const links = async () =>
  (
    await sql<{ namespaceId: string; webhookId: string }>(
      `SELECT "namespaceId", "webhookId" FROM "NamespaceWebhook"`,
    )
  )
    .map(({ namespaceId, webhookId }) => `${webhookId}:${namespaceId}`)
    .sort();

const webhookEnabled = async (organizationId: string) =>
  (
    await sql<{ webhookEnabled: boolean }>(
      `SELECT "webhookEnabled" FROM organization WHERE id = $1`,
      [organizationId],
    )
  )[0]?.webhookEnabled;

/** The 404 a NotFoundError answers (its own message stays internal). */
const expectNotFound = (svc: Services, error: unknown) => {
  expect(error).toBeInstanceOf(svc.NotFoundError);
  expect(svc.errors.toApiError(error)).toEqual({
    status: 404,
    error: {
      code: "not_found",
      message: "The requested resource was not found.",
      doc_url: expect.stringMatching(/\/api-reference\/errors#not-found$/),
    },
  });
};

let svc: Services;

beforeAll(async () => {
  svc = await load();
});

afterAll(async () => {
  await vercelFunctionsFake.drain();
  await svc.prisma.$disconnect();
});

beforeEach(async () => {
  await vercelFunctionsFake.drain();
  await truncateAll();
  await flushWorkerRedis();
  resetFakes();
  await seedWorld();
});

describe("hosting lookups", () => {
  it("reads a hosting page with the organization name only, no namespace column", async () => {
    for (const lookup of [
      { mode: "domain", value: "DOCS.Example.test" },
      { mode: "slug", value: "docs-hosted" },
    ] as const) {
      const page = await svc.findHostingPage(lookup);
      expect(page).toMatchObject({ id: HOSTING, namespaceId: NS });
      expect(page?.namespace).toEqual({ organization: { name: "Org B" } });
    }
  });

  it("returns null, not undefined, for an unknown domain or slug", async () => {
    expect(
      await svc.findHostingPage({ mode: "domain", value: "none.example.test" }),
    ).toBeNull();
    expect(
      await svc.findHostingPage({ mode: "slug", value: "none" }),
    ).toBeNull();
    expect(
      await svc.resolveHosting({ mode: "slug", value: "none" }),
    ).toBeNull();
  });

  it("resolves the routing fields, a NULL access list as []", async () => {
    expect(await svc.resolveHosting({ mode: "domain", value: DOMAIN })).toEqual(
      {
        id: HOSTING,
        slug: "docs-hosted",
        protected: true,
        namespaceId: NS,
        allowedEmails: [],
        allowedEmailDomains: ["b.example.test"],
      },
    );
  });

  it("lands on the active organization only while a member (optional id)", async () => {
    const slug = (activeOrganizationId: string | null, userId = USER) =>
      svc.getDefaultOrganizationSlug({ userId, activeOrganizationId });

    expect(await slug(ORG2)).toBe("orgb2");
    expect(await slug(ORG)).toBe("orgb");
    // another organization's id, or none: any organization of the user
    expect(["orgb", "orgb2"]).toContain(await slug(OTHER_ORG));
    expect(["orgb", "orgb2"]).toContain(await slug(null));
    expect(await slug(null, OTHER_USER)).toBe("orgbother");
    expect(await slug(ORG, "nobody")).toBeNull();
  });

  it("tells members of the namespace's organization", async () => {
    const member = (userId: string, namespaceId: string) =>
      svc.isNamespaceMember({ userId, namespaceId });

    expect(await member(USER, NS)).toBe(true);
    expect(await member(USER, OTHER_NS)).toBe(false);
    expect(await member(OTHER_USER, NS)).toBe(false);
    expect(await member(USER, "missing")).toBe(false);
    expect(
      await svc.checkHostingAccess(
        { namespaceId: NS, allowedEmails: [], allowedEmailDomains: [] },
        { id: USER, email: "someone@else.example.test" },
      ),
    ).toBe(true);
  });
});

describe("hosting services", () => {
  it("reads the hosting with its domain; none → null", async () => {
    expect(await svc.getHosting({ namespaceId: NS })).toMatchObject({
      id: HOSTING,
      domain: { id: "domb", slug: DOMAIN, hostingId: HOSTING },
    });
    expect(await svc.getHosting({ namespaceId: NS2 })).toBeNull();
  });

  it("enables hosting once, with the database's defaults", async () => {
    const before = await snapshot("Hosting");
    const hosting = await svc.enableHosting({ namespaceId: NS2 });

    expect(hosting).toMatchObject({
      namespaceId: NS2,
      title: "More",
      systemPrompt: null,
      protected: true,
      exampleQuestions: [],
      allowedEmails: [],
      topK: 50,
    });
    expect(hosting.slug).toMatch(/^more-/);
    expect(changedIds(before, await snapshot("Hosting"))).toEqual([hosting.id]);

    await expect(svc.enableHosting({ namespaceId: NS2 })).rejects.toMatchObject(
      {
        code: "conflict",
        message: "Hosting is already enabled for this namespace",
      },
    );
    await expect(
      svc.enableHosting({ namespaceId: "missing" }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("updates only the fields given, on the hosting only", async () => {
    const before = await snapshot("Hosting");
    const updated = await svc.updateHosting({
      namespaceId: NS,
      input: { title: "New title", allowedEmails: ["a@b.example.test"] },
    });

    expect(updated).toMatchObject({
      id: HOSTING,
      title: "New title",
      slug: "docs-hosted",
      allowedEmails: ["a@b.example.test"],
      allowedEmailDomains: ["b.example.test"],
      rerankConfig: { model: "cohere:rerank-v4.0-fast" },
    });
    expect(changedIds(before, await snapshot("Hosting"))).toEqual([HOSTING]);
  });

  it("stores a missing rerank config as SQL NULL", async () => {
    const hosting = await svc.enableHosting({ namespaceId: NS2 });
    await svc.updateHosting({ namespaceId: NS2, input: { title: "T" } });

    const [row] = await sql<{ isNull: boolean }>(
      `SELECT "rerankConfig" IS NULL AS "isNull" FROM "Hosting" WHERE id = $1`,
      [hosting.id],
    );
    expect(row?.isNull).toBe(true);
  });

  it("answers a taken slug with 409 and changes nothing", async () => {
    const before = await snapshot("Hosting");
    const error = await svc
      .updateHosting({
        namespaceId: NS,
        input: { title: "Changed", slug: "other-hosted" },
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(svc.errors.AgentsetApiError);
    expect(error).toMatchObject({
      code: "conflict",
      message: 'The slug "other-hosted" is already in use.',
    });
    expect(await snapshot("Hosting")).toEqual(before);
  });

  it("deletes only the namespace's hosting and its domain", async () => {
    const hostings = await snapshot("Hosting");
    const domains = await snapshot("Domain");

    await svc.deleteHosting({ namespaceId: NS });

    expect(changedIds(hostings, await snapshot("Hosting"))).toEqual([HOSTING]);
    expect(changedIds(domains, await snapshot("Domain"))).toEqual(["domb"]);
    expect(await svc.getHosting({ namespaceId: NS })).toBeNull();

    await expect(svc.deleteHosting({ namespaceId: NS })).rejects.toMatchObject({
      code: "not_found",
      message: "Hosting is not enabled for this namespace",
    });
  });
});

describe("domains", () => {
  it("finds a domain in any case, wildcards matched literally", async () => {
    await sql(`DELETE FROM "Domain" WHERE id = 'domb'`);
    await createSeeder().domain({
      id: "domwild",
      hostingId: HOSTING,
      slug: "a_b%c.example.test",
    });

    expect(await svc.domainExists("A_B%C.Example.test")).toBe(true);
    expect(await svc.domainExists("axbyc.example.test")).toBe(false);
    expect(await svc.domainExists("a_b%.example.test")).toBe(false);
    expect(await svc.domainExists("OTHER.example.test")).toBe(true);
    expect(await svc.domainExists("none.example.test")).toBe(false);
  });

  it("reads the hosting's id and domain fields only; null without hosting", async () => {
    expect(await svc.getHostingWithDomain({ namespaceId: NS })).toEqual({
      id: HOSTING,
      domain: {
        id: "domb",
        slug: DOMAIN,
        verified: false,
        lastChecked: expect.any(Date) as Date,
      },
    });
    expect(await svc.getHostingWithDomain({ namespaceId: NS2 })).toBeNull();
    await sql(`DELETE FROM "Domain" WHERE id = 'domb'`);
    expect(await svc.getHostingWithDomain({ namespaceId: NS })).toEqual({
      id: HOSTING,
      domain: null,
    });
  });

  it("removes only the hosting's domain", async () => {
    const before = await snapshot("Domain");
    expect(await svc.removeDomain({ namespaceId: NS })).toEqual({
      success: true,
    });
    expect(changedIds(before, await snapshot("Domain"))).toEqual(["domb"]);
  });
});

describe("API keys", () => {
  it("reads a key's scope and organization fields; unknown → null", async () => {
    expect(await svc.getApiKeyInfo(KEY)).toEqual({
      scope: "all",
      organizationId: ORG,
      organization: {
        name: "Org B",
        plan: "free",
        apiRatelimit: 60,
        searchLimit: 10000,
        searchUsage: 0,
        totalPages: 0,
        pagesLimit: 1000,
      },
    });
    expect(await svc.getApiKeyInfo("agentset_unknown")).toBeNull();
  });

  it("lists the organization's keys without the key column", async () => {
    const keys = await svc.listApiKeys({ organizationId: ORG });
    expect(keys.map((k) => k.id).sort()).toEqual(["keyb", "keyb2"]);
    for (const key of keys) expect(key).not.toHaveProperty("key");
  });

  it("reveals the default key of the organization only", async () => {
    expect(await svc.getDefaultApiKey({ organizationId: ORG })).toBe(KEY);
    expect(await svc.getDefaultApiKey({ organizationId: ORG2 })).toBeNull();
  });

  it("creates one key, returned with the key", async () => {
    const before = await snapshot("OrganizationApiKey");
    const created = await svc.createApiKey({
      organizationId: ORG2,
      label: "New",
      scope: "all",
    });

    expect(created).toMatchObject({
      organizationId: ORG2,
      label: "New",
      scope: "all",
    });
    expect(created.key).toMatch(/^agentset_[A-Za-z]{16}$/);
    expect(changedIds(before, await snapshot("OrganizationApiKey"))).toEqual([
      created.id,
    ]);
  });

  it("deletes the organization's key only; another's → 404", async () => {
    const before = await snapshot("OrganizationApiKey");
    await expect(
      svc.deleteApiKey({ id: "keybother", organizationId: ORG }),
    ).rejects.toMatchObject({
      code: "not_found",
      message: "API key not found",
    });
    expect(await snapshot("OrganizationApiKey")).toEqual(before);

    await svc.deleteApiKey({ id: "keyb2", organizationId: ORG });
    expect(changedIds(before, await snapshot("OrganizationApiKey"))).toEqual([
      "keyb2",
    ]);
  });
});

describe("organizations", () => {
  const ORG_FIELDS = [
    "apiRatelimit",
    "id",
    "name",
    "pagesLimit",
    "plan",
    "searchLimit",
    "searchUsage",
    "totalPages",
  ];

  it("reads a membership by organization id or slug; none → null", async () => {
    for (const membership of [
      await svc.getMembership({ organizationId: ORG2, userId: USER }),
      await svc.getMembershipBySlug({ slug: "orgb2", userId: USER }),
    ]) {
      expect(membership?.role).toBe("admin");
      expect(Object.keys(membership!.organization).sort()).toEqual(ORG_FIELDS);
    }
    expect(
      await svc.getMembership({ organizationId: OTHER_ORG, userId: USER }),
    ).toBeNull();
    expect(
      await svc.getMembershipBySlug({ slug: "orgbother", userId: USER }),
    ).toBeNull();
  });

  it("finds an ACTIVE namespace of the user's organizations only", async () => {
    const found = await svc.getNamespaceForMember({
      namespaceId: NS,
      userId: USER,
    });
    expect(found?.namespace).toMatchObject({ id: NS, organizationId: ORG });
    expect(found?.role).toBe("owner");
    expect(Object.keys(found!.organization).sort()).toEqual(ORG_FIELDS);

    expect(
      await svc.getNamespaceForMember({ namespaceId: NS, userId: OTHER_USER }),
    ).toBeNull();
    await sql(`UPDATE namespace SET status = 'DELETING' WHERE id = $1`, [NS]);
    expect(
      await svc.getNamespaceForMember({ namespaceId: NS, userId: USER }),
    ).toBeNull();
  });

  it("reads the organization with the caller's membership only", async () => {
    await createSeeder().member({
      id: "mb4",
      organizationId: ORG,
      userId: OTHER_USER,
      role: "member",
    });
    const organization = await svc.getOrganizationForMember({
      organizationId: ORG,
      userId: OTHER_USER,
    });
    expect(organization).toMatchObject({ id: ORG, slug: "orgb" });
    expect(organization?.members).toEqual([{ id: "mb4", role: "member" }]);
    expect(
      await svc.getOrganizationForMember({
        organizationId: OTHER_ORG,
        userId: USER,
      }),
    ).toBeNull();
  });

  it("lists ACTIVE organizations oldest first, with ACTIVE namespaces", async () => {
    await sql(`UPDATE namespace SET status = 'DELETING' WHERE id = $1`, [NS2]);
    const organizations = await svc.listUserOrganizations({ userId: USER });
    expect(organizations.map((o) => o.id)).toEqual([ORG, ORG2]);
    expect(organizations[0]!.namespaces).toEqual([
      { id: NS, name: "Docs", slug: "docs" },
    ]);

    await sql(`UPDATE organization SET status = 'DELETING' WHERE id = $1`, [
      ORG,
    ]);
    expect(
      (await svc.listUserOrganizations({ userId: USER })).map((o) => o.id),
    ).toEqual([ORG2]);
  });

  it("lists members with their user and pending invitations only", async () => {
    const seed = createSeeder();
    await seed.invitation({
      id: "invpending",
      organizationId: ORG,
      inviterId: USER,
    });
    await seed.invitation({
      id: "invaccepted",
      organizationId: ORG,
      inviterId: USER,
      status: "accepted",
    });
    await seed.invitation({
      id: "invother",
      organizationId: OTHER_ORG,
      inviterId: OTHER_USER,
    });

    const { members, invitations } = await svc.listMembersAndInvitations({
      organizationId: ORG,
    });
    expect(members.map((m) => [m.id, m.user.email])).toEqual([
      ["mb1", "owner@b.example.test"],
    ]);
    expect(invitations.map((i) => i.id)).toEqual(["invpending"]);
  });

  it("deletes only the organization's API keys and marks it DELETING", async () => {
    const keys = await snapshot("OrganizationApiKey");
    const organizations = await snapshot("organization");

    await svc.deleteOrganization({ organizationId: ORG });

    expect(changedIds(keys, await snapshot("OrganizationApiKey"))).toEqual([
      "keyb",
      "keyb2",
    ]);
    expect(changedIds(organizations, await snapshot("organization"))).toEqual([
      ORG,
    ]);
    const [org] = await sql<{ status: string }>(
      `SELECT status FROM organization WHERE id = $1`,
      [ORG],
    );
    expect(org?.status).toBe("DELETING");
  });

  it("deletes nothing for a missing organization (R8)", async () => {
    const keys = await snapshot("OrganizationApiKey");
    const error = await svc
      .deleteOrganization({ organizationId: "missing" })
      .catch((e: unknown) => e);

    expectNotFound(svc, error);
    expect(await snapshot("OrganizationApiKey")).toEqual(keys);
    await expect(
      svc.startOrganizationDeletion({ organizationId: "missing" }),
    ).rejects.toMatchObject({
      code: "not_found",
      message: "Organization not found",
    });
  });

  it("reads the billing fields; a missing organization → 404", async () => {
    expect(await svc.getBillingOrganization(ORG)).toEqual({
      id: ORG,
      slug: "orgb",
      stripeId: null,
    });
    await expect(svc.getBillingOrganization("missing")).rejects.toMatchObject({
      code: "not_found",
      message: "Organization not found",
    });
  });
});

describe("webhooks", () => {
  const create = (namespaceIds?: string[]) =>
    svc.createWebhook({
      name: "New",
      url: "https://hooks.example.test/new",
      triggers: ["document.ready"],
      namespaceIds,
      organizationId: ORG2,
    });

  it("creates the webhook with its namespace filter and turns webhooks on", async () => {
    const seed = createSeeder();
    await seed.namespace({ id: "nsb3", organizationId: ORG2 });
    // USER is an admin of ORG2: only the owner is emailed
    await seed.member({
      id: "mb5",
      organizationId: ORG2,
      userId: OTHER_USER,
      role: "owner",
    });
    const webhook = await create(["nsb3"]);

    expect(webhook).toEqual({
      id: expect.stringMatching(/^wh_/) as string,
      name: "New",
      url: "https://hooks.example.test/new",
      secret: expect.stringMatching(/^whsec_/) as string,
      triggers: ["document.ready"],
      disabledAt: null,
      namespaces: [{ namespaceId: "nsb3" }],
    });
    expect(await links()).toContain(`${webhook.id}:nsb3`);
    expect(await webhookEnabled(ORG2)).toBe(true);
    await vercelFunctionsFake.drain();
    expect(resendSink.emails.map((e) => e.to)).toEqual([
      "other@b.example.test",
    ]);
  });

  it("creates nothing when a namespace link fails (one transaction)", async () => {
    const webhooks = await snapshot("Webhook");
    const before = await links();

    await expect(create(["missing"])).rejects.toThrow();

    expect(await snapshot("Webhook")).toEqual(webhooks);
    expect(await links()).toEqual(before);
    expect(await webhookEnabled(ORG2)).toBe(false);
  });

  it("lists the organization's webhooks newest first, without secrets", async () => {
    await sql(`UPDATE "Webhook" SET "createdAt" = $1 WHERE id = $2`, [
      "2030-01-01 00:00:00",
      WH2,
    ]);
    const webhooks = await svc.listWebhooks({ organizationId: ORG });

    expect(webhooks.map((w) => w.id)).toEqual([WH2, WH]);
    for (const webhook of webhooks)
      expect(webhook).not.toHaveProperty("secret");
    expect(webhooks[1]!.namespaces).toEqual([{ namespaceId: NS }]);
  });

  it("replaces only this webhook's namespace filter, leaving updatedAt", async () => {
    const webhooks = await snapshot("Webhook");

    const updated = await svc.updateWebhook({
      id: WH,
      organizationId: ORG,
      input: { namespaceIds: [NS2] },
    });

    expect(updated.namespaces).toEqual([{ namespaceId: NS2 }]);
    expect(await links()).toEqual([`${WH}:${NS2}`, `${OTHER_WH}:${OTHER_NS}`]);
    // Prisma's nested write left the webhook row as it was
    expect(await snapshot("Webhook")).toEqual(webhooks);

    await svc.updateWebhook({
      id: WH,
      organizationId: ORG,
      input: { namespaceIds: [] },
    });
    expect(await links()).toEqual([`${OTHER_WH}:${OTHER_NS}`]);
  });

  it("changes nothing, updatedAt included, without fields", async () => {
    const webhooks = await snapshot("Webhook");
    const updated = await svc.updateWebhook({
      id: WH,
      organizationId: ORG,
      input: {},
    });
    expect(updated).toMatchObject({
      id: WH,
      namespaces: [{ namespaceId: NS }],
    });
    expect(await snapshot("Webhook")).toEqual(webhooks);
  });

  it("updates the fields given on the webhook only", async () => {
    const webhooks = await snapshot("Webhook");
    const updated = await svc.updateWebhook({
      id: WH,
      organizationId: ORG,
      input: { name: "Renamed" },
    });
    expect(updated).toMatchObject({
      name: "Renamed",
      url: "https://hooks.example.test/b",
      namespaces: [{ namespaceId: NS }],
    });
    expect(changedIds(webhooks, await snapshot("Webhook"))).toEqual([WH]);
  });

  it("rolls the fields back when the new namespace filter fails", async () => {
    const webhooks = await snapshot("Webhook");
    const before = await links();

    await expect(
      svc.updateWebhook({
        id: WH,
        organizationId: ORG,
        input: { name: "Renamed", namespaceIds: ["missing"] },
      }),
    ).rejects.toThrow();

    expect(await snapshot("Webhook")).toEqual(webhooks);
    expect(await links()).toEqual(before);
  });

  it("rejects a URL another webhook of the organization has (optional self)", async () => {
    const url = "https://hooks.example.test/b";
    await expect(
      svc.validateWebhook({ input: { url }, organizationId: ORG }),
    ).rejects.toMatchObject({ code: "conflict" });
    await expect(
      svc.validateWebhook({
        input: { url },
        organizationId: ORG,
        webhook: { id: WH },
      }),
    ).resolves.toBeUndefined();
    await expect(
      svc.validateWebhook({ input: { url }, organizationId: OTHER_ORG }),
    ).resolves.toBeUndefined();
    await expect(
      svc.validateWebhook({
        input: { namespaceIds: [NS, OTHER_NS] },
        organizationId: ORG,
      }),
    ).rejects.toMatchObject({ code: "bad_request" });
  });

  it("deletes the organization's webhook only; another's → 404", async () => {
    await sql(`UPDATE organization SET "webhookEnabled" = true`);
    const webhooks = await snapshot("Webhook");
    await expect(
      svc.deleteWebhook({ id: OTHER_WH, organizationId: ORG }),
    ).rejects.toMatchObject({
      code: "not_found",
      message: "Webhook not found",
    });
    expect(await snapshot("Webhook")).toEqual(webhooks);

    await svc.deleteWebhook({ id: WH, organizationId: ORG });
    expect(changedIds(webhooks, await snapshot("Webhook"))).toEqual([WH]);
    expect(await links()).toEqual([`${OTHER_WH}:${OTHER_NS}`]);
    // WH2 is still enabled
    expect(await webhookEnabled(ORG)).toBe(true);

    await svc.deleteWebhook({ id: WH2, organizationId: ORG });
    expect(await webhookEnabled(ORG)).toBe(false);
    expect(await webhookEnabled(OTHER_ORG)).toBe(true);
  });

  it("disables and re-enables one webhook, following with the org flag", async () => {
    await sql(
      `UPDATE "Webhook" SET "consecutiveFailures" = 3, "lastFailedAt" = $1`,
      ["2025-01-01 00:00:00"],
    );
    await svc.toggleWebhook({ id: WH2, organizationId: ORG });
    const webhooks = await snapshot("Webhook");

    const disabled = await svc.toggleWebhook({ id: WH, organizationId: ORG });
    expect(disabled.disabledAt).toBeInstanceOf(Date);
    expect(changedIds(webhooks, await snapshot("Webhook"))).toEqual([WH]);
    expect(await webhookEnabled(ORG)).toBe(false);

    expect(await svc.toggleWebhook({ id: WH, organizationId: ORG })).toEqual({
      disabledAt: null,
    });
    const [row] = await sql<{ consecutiveFailures: number; failed: boolean }>(
      `SELECT "consecutiveFailures", "lastFailedAt" IS NULL AS failed
         FROM "Webhook" WHERE id = $1`,
      [WH],
    );
    expect(row).toEqual({ consecutiveFailures: 0, failed: true });
    expect(await webhookEnabled(ORG)).toBe(true);

    await expect(
      svc.toggleWebhook({ id: OTHER_WH, organizationId: ORG }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("replaces the secret of the webhook only", async () => {
    const webhooks = await snapshot("Webhook");
    const { secret } = await svc.regenerateWebhookSecret({
      id: WH,
      organizationId: ORG,
    });
    expect(secret).toMatch(/^whsec_/);
    expect(changedIds(webhooks, await snapshot("Webhook"))).toEqual([WH]);
  });

  it("fails the org flag update for a missing organization (R8)", async () => {
    expectNotFound(
      svc,
      await svc
        .toggleWebhooksForOrganization({ organizationId: "missing" })
        .catch((e: unknown) => e),
    );
  });
});

describe("hosted search usage", () => {
  it("adds the queries to the namespace's organization only, after the response", async () => {
    const organizations = await snapshot("organization");
    const namespaces = await snapshot("namespace");

    svc.incrementSearchUsage(NS, 3);
    await vercelFunctionsFake.drain();

    expect(vercelFunctionsFake.rejected).toEqual([]);
    expect(changedIds(organizations, await snapshot("organization"))).toEqual([
      ORG,
    ]);
    const [org] = await sql<{ searchUsage: number }>(
      `SELECT "searchUsage" FROM organization WHERE id = $1`,
      [ORG],
    );
    expect(org?.searchUsage).toBe(3);
    // as Prisma's nested update: the namespace row stays as it is
    expect(await snapshot("namespace")).toEqual(namespaces);
  });

  it("fails the background work for a missing namespace", async () => {
    const organizations = await snapshot("organization");
    svc.incrementSearchUsage("missing", 1);
    await vercelFunctionsFake.drain();
    expect(vercelFunctionsFake.rejected).toEqual(["Namespace not found"]);
    expect(await snapshot("organization")).toEqual(organizations);
  });
});
