/**
 * deleteOrganization, the database (Drizzle) and the cache faked: the
 * organization's API keys are expired before anything changes and again
 * after their rows go, and only that organization's keys are deleted.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { FakeWrite } from "./drizzle-fake";
import { createDrizzleFake } from "./drizzle-fake";

const load = async ({ expires = true } = {}) => {
  vi.resetModules();
  const calls: string[] = [];
  const keys = [
    { key: "agentset_KeyOne", organizationId: "org_1" },
    { key: "agentset_KeyTwo", organizationId: "org_1" },
    { key: "agentset_Other", organizationId: "org_2" },
  ];
  const db = createDrizzleFake({
    query: {
      organizationApiKey: {
        findMany: vi.fn(({ where }: { where: { organizationId: string } }) =>
          Promise.resolve(
            keys
              .filter((k) => k.organizationId === where.organizationId)
              .map(({ key }) => ({ key })),
          ),
        ),
      },
    },
    onWrite: (write: FakeWrite) => {
      if (write.op === "update") {
        calls.push("status");
        return [{ id: "org_1", stripeId: "cus_1" }];
      }
      calls.push("delete keys");
      return [];
    },
  });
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
  const cancelSubscription = vi.fn(() => Promise.resolve());
  vi.doMock("../src/services/organizations/cache", () => ({
    expireOrganizationCache,
  }));
  vi.doMock("@agentset/db/client", () => ({ drizzleDb: db }));
  vi.doMock("@agentset/jobs", () => ({ triggerDeleteOrganization }));
  vi.doMock("@agentset/stripe", () => ({ cancelSubscription }));

  const { deleteOrganization } =
    await import("../src/services/organizations/delete");
  return {
    deleteOrganization,
    db,
    expireOrganizationCache,
    triggerDeleteOrganization,
    cancelSubscription,
    calls,
  };
};

afterEach(() => {
  for (const path of [
    "../src/services/organizations/cache",
    "@agentset/db/client",
    "@agentset/jobs",
    "@agentset/stripe",
  ]) {
    vi.doUnmock(path);
  }
});

describe("deleteOrganization", () => {
  it("removes the organization's API keys and expires their cache before the job", async () => {
    const {
      deleteOrganization,
      db,
      expireOrganizationCache,
      cancelSubscription,
      calls,
    } = await load();

    await deleteOrganization({ organizationId: "org_1" });

    expect(db.writes).toEqual([
      {
        op: "update",
        table: "organization",
        values: { status: "DELETING" },
        where: { sql: '"organization"."id" = $1', params: ["org_1"] },
      },
      {
        op: "delete",
        table: "OrganizationApiKey",
        where: {
          sql: '"OrganizationApiKey"."organizationId" = $1',
          params: ["org_1"],
        },
      },
    ]);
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
    expect(cancelSubscription).toHaveBeenCalledWith("cus_1");
  });

  it("changes nothing when the cache can't be expired", async () => {
    const { deleteOrganization, db, triggerDeleteOrganization } = await load({
      expires: false,
    });

    await expect(
      deleteOrganization({ organizationId: "org_1" }),
    ).rejects.toThrow();

    expect(db.writes).toEqual([]);
    expect(triggerDeleteOrganization).not.toHaveBeenCalled();
  });
});
