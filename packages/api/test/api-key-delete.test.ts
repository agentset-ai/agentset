/**
 * deleteApiKey (I13), the database and the cache faked: only a key of the
 * given organization is found (S-1), its cache entry is expired before the
 * row goes (K4), and a failed expiry keeps the key for a retry.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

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
  const db = {
    organizationApiKey: {
      findFirst: vi.fn(
        ({ where }: { where: { id: string; organizationId: string } }) =>
          Promise.resolve(
            keys.find(
              (key) =>
                key.id === where.id &&
                key.organizationId === where.organizationId,
            ) ?? null,
          ),
      ),
      delete: vi.fn(({ where }: { where: { id: string } }) => {
        calls.push(`delete ${where.id}`);
        const index = keys.findIndex((key) => key.id === where.id);
        return Promise.resolve(keys.splice(index, 1)[0]);
      }),
    },
  };
  vi.doMock("../src/api-key", () => ({ expireApiKeys }));
  vi.doMock("@agentset/db/client", () => ({ db }));

  const { deleteApiKey } = await import("../src/services/api-key/delete");
  return { deleteApiKey, db, keys, expireApiKeys, calls };
};

afterEach(() => {
  vi.doUnmock("../src/api-key");
  vi.doUnmock("@agentset/db/client");
});

describe("deleteApiKey", () => {
  it("expires the key's cache entry, then deletes the row", async () => {
    const { deleteApiKey, keys, calls } = await load();

    await deleteApiKey({ id: "key_a", organizationId: "org_a" });

    expect(calls).toEqual(["expire agentset_OrgAKey", "delete key_a"]);
    expect(keys.map((key) => key.id)).toEqual(["key_b"]);
  });

  it("keeps the key when its cache entry can't be expired", async () => {
    const { deleteApiKey, db, keys } = await load({ expires: false });

    await expect(
      deleteApiKey({ id: "key_a", organizationId: "org_a" }),
    ).rejects.toMatchObject({ code: "internal_server_error" });

    expect(db.organizationApiKey.delete).not.toHaveBeenCalled();
    expect(keys.map((key) => key.id)).toEqual(["key_a", "key_b"]);
  });

  it("answers not found for another organization's key (S-1)", async () => {
    const { deleteApiKey, db, keys, expireApiKeys } = await load();

    await expect(
      deleteApiKey({ id: "key_b", organizationId: "org_a" }),
    ).rejects.toMatchObject({
      code: "not_found",
      message: "API key not found",
    });

    expect(db.organizationApiKey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "key_b", organizationId: "org_a" },
      }),
    );
    expect(expireApiKeys).not.toHaveBeenCalled();
    expect(db.organizationApiKey.delete).not.toHaveBeenCalled();
    expect(keys.map((key) => key.id)).toEqual(["key_a", "key_b"]);
  });
});
