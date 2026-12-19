import { afterEach, describe, expect, it, vi } from "vitest";

const load = async () => {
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
  const revalidateTag = vi.fn((tag: string) => calls.push(`expire ${tag}`));
  const triggerDeleteOrganization = vi.fn(() => {
    calls.push("job");
    return Promise.resolve();
  });
  vi.doMock("next/cache", () => ({ revalidateTag }));
  vi.doMock("@agentset/db", () => ({
    OrganizationStatus: { DELETING: "DELETING" },
  }));
  vi.doMock("@agentset/db/client", () => ({ db }));
  vi.doMock("@agentset/jobs", () => ({ triggerDeleteOrganization }));
  vi.doMock("@agentset/stripe", () => ({
    cancelSubscription: vi.fn(() => Promise.resolve()),
  }));

  const { deleteOrganization } =
    await import("@/services/organizations/delete");
  return { deleteOrganization, db, revalidateTag, calls };
};

afterEach(() => {
  for (const path of [
    "next/cache",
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
    const { deleteOrganization, db, revalidateTag, calls } = await load();

    await deleteOrganization({ organizationId: "org_1" });

    expect(db.organizationApiKey.deleteMany).toHaveBeenCalledWith({
      where: { organizationId: "org_1" },
    });
    expect(revalidateTag.mock.calls).toEqual([
      ["apiKey:agentset_KeyOne", { expire: 0 }],
      ["apiKey:agentset_KeyTwo", { expire: 0 }],
    ]);
    expect(calls.indexOf("delete keys")).toBeLessThan(calls.indexOf("job"));
    expect(calls.at(-1)).toBe("job");
  });
});
