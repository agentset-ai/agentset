/**
 * deleteApiKey (I13), the database and the cache faked: only a key of the
 * given organization is found, its cache entry is expired before the
 * row goes (K4), and a failed expiry keeps the key for a retry.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDrizzleFake } from "./drizzle-fake";

const KEYS = [
  { id: "key_a", key: "agentset_OrgAKey", organizationId: "org_a" },
  { id: "key_b", key: "agentset_OrgBKey", organizationId: "org_b" },
];

const load = async ({ expires = true } = {}) => {
  vi.resetModules();
  const calls: string[] = [];
  const keys = KEYS.map((key) => ({ ...key }));
  const expireApiKeys = vi.fn((values: string[]) => {
    calls.push(`expire ${values.join(",")}`);
    return Promise.resolve(expires);
  });
  const db = createDrizzleFake({
    query: {
      organizationApiKey: {
        findFirst: vi.fn(
          ({ where }: { where: { id: string; organizationId: string } }) =>
            Promise.resolve(
              keys.find(
                (key) =>
                  key.id === where.id &&
                  key.organizationId === where.organizationId,
              ),
            ),
        ),
      },
    },
    // delete(organizationApiKey).where(id = $1).returning({ id })
    onWrite: ({ where }) => {
      const id = where!.params[0] as string;
      calls.push(`delete ${id}`);
      const index = keys.findIndex((key) => key.id === id);
      return index < 0
        ? []
        : keys.splice(index, 1).map((key) => ({ id: key.id }));
    },
  });
  vi.doMock("../src/api-key", () => ({ expireApiKeys }));
  vi.doMock("@agentset/db/client", () => ({ drizzleDb: db }));

  const { deleteApiKey } = await import("../src/services/api-key/delete");
  return { deleteApiKey, db, keys, expireApiKeys, calls };
};

afterEach(() => {
  vi.doUnmock("../src/api-key");
  vi.doUnmock("@agentset/db/client");
});

describe("deleteApiKey", () => {
  it("expires the key's cache entry, then deletes the row", async () => {
    const { deleteApiKey, db, keys, calls } = await load();

    await deleteApiKey({ id: "key_a", organizationId: "org_a" });

    expect(calls).toEqual(["expire agentset_OrgAKey", "delete key_a"]);
    expect(db.writes).toEqual([
      {
        op: "delete",
        table: "OrganizationApiKey",
        where: { sql: '"OrganizationApiKey"."id" = $1', params: ["key_a"] },
      },
    ]);
    expect(keys.map((key) => key.id)).toEqual(["key_b"]);
  });

  it("keeps the key when its cache entry can't be expired", async () => {
    const { deleteApiKey, db, keys } = await load({ expires: false });

    await expect(
      deleteApiKey({ id: "key_a", organizationId: "org_a" }),
    ).rejects.toMatchObject({ code: "internal_server_error" });

    expect(db.writes).toEqual([]);
    expect(keys.map((key) => key.id)).toEqual(["key_a", "key_b"]);
  });

  it("answers not found for another organization's key", async () => {
    const { deleteApiKey, db, keys, expireApiKeys } = await load();

    await expect(
      deleteApiKey({ id: "key_b", organizationId: "org_a" }),
    ).rejects.toMatchObject({
      code: "not_found",
      message: "API key not found",
    });

    expect(db.query.organizationApiKey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "key_b", organizationId: "org_a" },
      }),
    );
    expect(expireApiKeys).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
    expect(keys.map((key) => key.id)).toEqual(["key_a", "key_b"]);
  });

  it("throws NotFoundError when the key goes between the read and the delete (R8)", async () => {
    const { deleteApiKey, keys, expireApiKeys } = await load();
    // another request deletes the key while this one expires its entry
    expireApiKeys.mockImplementationOnce(() => {
      keys.splice(0, 1);
      return Promise.resolve(true);
    });

    await expect(
      deleteApiKey({ id: "key_a", organizationId: "org_a" }),
    ).rejects.toMatchObject({ name: "NotFoundError" });
  });
});
