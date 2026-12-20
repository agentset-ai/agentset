import { afterEach, describe, expect, it, vi } from "vitest";

const load = async ({ expires = true } = {}) => {
  vi.resetModules();
  const calls: string[] = [];
  const keys = [
    { key: "agentset_KeyOne", organizationId: "org_1" },
    { key: "agentset_KeyTwo", organizationId: "org_1" },
    { key: "agentset_Other", organizationId: "org_2" },
  ];
  const db = {
    organization: {
      update: vi.fn(() => {
        calls.push("status");
        return Promise.resolve({
          id: "org_1",
          stripeId: "cus_1",
          namespaces: [],
        });
      }),
    },
    organizationApiKey: {
      findMany: vi.fn(({ where }: { where: { organizationId: string } }) =>
        Promise.resolve(
          keys
            .filter((k) => k.organizationId === where.organizationId)
            .map(({ key }) => ({ key })),
        ),
      ),
      deleteMany: vi.fn(() => {
        calls.push("delete keys");
        return Promise.resolve({ count: 2 });
      }),
    },
  };
  const expireOrganizationCache = vi.fn(
    (organizationId: string, options: { apiKeys: string[] }) => {
      calls.push(`expire ${organizationId} ${options.apiKeys.join(",")}`);
      return Promise.resolve(expires);
    },
  );
  const triggerDeleteOrganization = vi.fn(() => {
    calls.push("job");
    return Promise.resolve();
  });
  vi.doMock("@agentset/api/services/organizations/cache", () => ({
    expireOrganizationCache,
  }));
  vi.doMock("@agentset/db", () => ({
    OrganizationStatus: { DELETING: "DELETING" },
  }));
  vi.doMock("@agentset/db/client", () => ({ db }));
  vi.doMock("@agentset/jobs", () => ({ triggerDeleteOrganization }));
  vi.doMock("@agentset/stripe", () => ({
    cancelSubscription: vi.fn(() => Promise.resolve()),
  }));

  const { deleteOrganization } =
    await import("@agentset/api/services/organizations/delete");
  return {
    deleteOrganization,
    db,
    expireOrganizationCache,
    triggerDeleteOrganization,
    calls,
  };
};

afterEach(() => {
  for (const path of [
    "@agentset/api/services/organizations/cache",
    "@agentset/db",
    "@agentset/db/client",
    "@agentset/jobs",
    "@agentset/stripe",
  ]) {
    vi.doUnmock(path);
  }
});

describe("deleteOrganization", () => {
  it("removes the organization's API keys and expires their cache before the job", async () => {
    const { deleteOrganization, db, expireOrganizationCache, calls } =
      await load();

    await deleteOrganization({ organizationId: "org_1" });

    expect(db.organizationApiKey.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: "org_1" },
    });
    // by key and by the org tag (namespaces too): before anything changes,
    // and again after the delete for entries stored in between
    const expire = [
      "org_1",
      { apiKeys: ["agentset_KeyOne", "agentset_KeyTwo"] },
    ];
    expect(expireOrganizationCache.mock.calls).toEqual([expire, expire]);
    expect(calls).toEqual([
      "expire org_1 agentset_KeyOne,agentset_KeyTwo",
      "status",
      "delete keys",
      "expire org_1 agentset_KeyOne,agentset_KeyTwo",
      "job",
    ]);
  });

  it("changes nothing when the cache can't be expired", async () => {
    const { deleteOrganization, db, triggerDeleteOrganization } = await load({
      expires: false,
    });

    await expect(
      deleteOrganization({ organizationId: "org_1" }),
    ).rejects.toThrow();

    expect(db.organization.update).not.toHaveBeenCalled();
    expect(db.organizationApiKey.deleteMany).not.toHaveBeenCalled();
    expect(triggerDeleteOrganization).not.toHaveBeenCalled();
  });
});
