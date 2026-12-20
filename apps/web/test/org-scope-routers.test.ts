import { afterEach, describe, expect, it, vi } from "vitest";

import { createFakeRedis } from "@agentset/test-utils/fakes";

import { mockWebEnv } from "./helpers/env";

type Role = "owner" | "admin" | "member";
type MemberFilter = { userId: string; role?: { in: string[] } };

const ORG_ID = "org_1";
// the dashboard sends the prefixed id; the db holds the raw one
const NAMESPACE_ID = "ns_1";
const NAMESPACE_DB_ID = "1";
const USER_ID = "user_1";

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
    namespace: {
      findFirst: vi.fn(
        ({
          where,
        }: {
          where: {
            id: string;
            organization: { members: { some: MemberFilter } };
          };
        }) =>
          Promise.resolve(
            where.id === NAMESPACE_DB_ID &&
              matches(where.organization.members.some)
              ? { id: NAMESPACE_DB_ID, organizationId: ORG_ID }
              : null,
          ),
      ),
      findUnique: vi.fn(() => Promise.resolve(null)),
    },
    hosting: {
      findFirst: vi.fn(
        ({
          where,
        }: {
          where: {
            namespace: {
              id: string;
              organization: { members: { some: MemberFilter } };
            };
          };
        }) =>
          Promise.resolve(
            where.namespace.id === NAMESPACE_DB_ID &&
              matches(where.namespace.organization.members.some)
              ? { id: "hosting_1" }
              : null,
          ),
      ),
    },
    domain: {
      findUnique: vi.fn(() =>
        Promise.resolve({ id: "dom_1", slug: "docs.example.com" }),
      ),
      create: vi.fn(({ data }: { data: object }) =>
        Promise.resolve({ id: "dom_2", ...data }),
      ),
      delete: vi.fn(() =>
        Promise.resolve({ id: "dom_1", slug: "docs.example.com" }),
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

  vi.doMock("@agentset/api/services/hosting/get", () => ({
    getHosting: vi.fn(() => Promise.resolve({ id: "hosting_1" })),
  }));
  vi.doMock("@agentset/api/services/hosting/enable", () => ({
    enableHosting: vi.fn(() => Promise.resolve({ id: "hosting_1" })),
  }));
  vi.doMock("@agentset/api/services/hosting/update", () => ({
    updateHosting: vi.fn(() => Promise.resolve({ id: "hosting_1" })),
  }));

  vi.doMock("@agentset/api/domains/add-domain", () => ({
    addDomainToVercel: vi.fn(() => Promise.resolve({})),
  }));
  vi.doMock("@agentset/api/domains/remove-domain", () => ({
    removeDomainFromVercel: vi.fn(() => Promise.resolve({})),
  }));
  vi.doMock("@agentset/api/domains/get-domain-response", () => ({
    getDomainResponse: vi.fn(() =>
      Promise.resolve({ error: { code: "not_found", message: "Not found" } }),
    ),
    isDomainOnProject: vi.fn(() => Promise.resolve(true)),
  }));
  vi.doMock("@agentset/api/domains/get-config-response", () => ({
    getConfigResponse: vi.fn(() => Promise.resolve({})),
  }));
  vi.doMock("@agentset/api/domains/verify-domain", () => ({
    verifyDomain: vi.fn(() => Promise.resolve({})),
  }));
  vi.doMock("@agentset/api/domains/utils", () => ({
    validateDomain: vi.fn(() => Promise.resolve({ error: null })),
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
};

const MOCKED_MODULES = [
  "@/env.client",
  "@/env.server",
  "@/lib/auth",
  "@agentset/db/client",
  "@agentset/api/redis",
  "@/lib/utils",
  "@agentset/api/services/hosting/get",
  "@agentset/api/services/hosting/enable",
  "@agentset/api/services/hosting/update",
  "@agentset/api/domains/add-domain",
  "@agentset/api/domains/remove-domain",
  "@agentset/api/domains/get-domain-response",
  "@agentset/api/domains/get-config-response",
  "@agentset/api/domains/verify-domain",
  "@agentset/api/domains/utils",
  "@agentset/jobs",
  "@agentset/demo",
  "@agentset/api/services/namespaces/delete",
  "@agentset/api/services/namespaces/validate",
];

const load = async (role: Role | null) => {
  vi.resetModules();
  mockModules();
  const db = createDb(role);

  const { createCallerFactory, createTRPCRouter } =
    await import("@/server/api/trpc");
  const router = createTRPCRouter({
    domain: (await import("@/server/api/routers/domains")).domainsRouter,
    hosting: (await import("@/server/api/routers/hosting")).hostingRouter,
  });
  const caller = createCallerFactory(router)({
    db,
    session: { user: { id: USER_ID, email: "user@example.com" } },
    headers: new Headers(),
  } as never);

  return { caller, db };
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const path of MOCKED_MODULES) vi.doUnmock(path);
});

const ADMIN_ROLES: Role[] = ["admin", "owner"];

describe("hosting", () => {
  const mutations = {
    enable: (caller: Awaited<ReturnType<typeof load>>["caller"]) =>
      caller.hosting.enable({ namespaceId: NAMESPACE_ID }),
    update: (caller: Awaited<ReturnType<typeof load>>["caller"]) =>
      caller.hosting.update({ namespaceId: NAMESPACE_ID, title: "Docs" }),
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
      const { caller } = await load("member");

      await expect(mutations[name](caller)).rejects.toMatchObject({
        code: "NOT_FOUND",
      });
    },
  );

  it("lets members read the hosting", async () => {
    const { caller } = await load("member");

    await expect(
      caller.hosting.get({ namespaceId: NAMESPACE_ID }),
    ).resolves.toEqual({ id: "hosting_1" });
  });
});

describe("domain", () => {
  it.each(ADMIN_ROLES)("lets an %s add and remove domains", async (role) => {
    const { caller, db } = await load(role);
    db.domain.findUnique.mockResolvedValueOnce(null as never);

    await caller.domain.add({
      namespaceId: NAMESPACE_ID,
      domain: "docs.example.com",
    });
    await caller.domain.remove({ namespaceId: NAMESPACE_ID });

    expect(db.domain.create).toHaveBeenCalled();
    expect(db.domain.delete).toHaveBeenCalled();
  });

  it("rejects members on add and remove", async () => {
    const { caller, db } = await load("member");

    await expect(
      caller.domain.add({
        namespaceId: NAMESPACE_ID,
        domain: "docs.example.com",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      caller.domain.remove({ namespaceId: NAMESPACE_ID }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(db.domain.create).not.toHaveBeenCalled();
    expect(db.domain.delete).not.toHaveBeenCalled();
  });

  it("lets members check the domain status", async () => {
    const { caller } = await load("member");

    await expect(
      caller.domain.checkStatus({ namespaceId: NAMESPACE_ID }),
    ).resolves.toMatchObject({ status: "Domain Not Found" });
  });
});
