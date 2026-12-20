import { afterEach, describe, expect, it, vi } from "vitest";

type Role = "owner" | "admin" | "member";

const KEYS = [
  { id: "key_a", key: "agentset_OrgAKey", organizationId: "org_a" },
  { id: "key_b", key: "agentset_OrgBKey", organizationId: "org_b" },
];

// `role` is the user's role in org_a; the user isn't a member of org_b
const loadRouter = async (role: Role | null, { expires = true } = {}) => {
  vi.resetModules();
  const calls: string[] = [];
  const expireApiKeys = vi.fn((keys: string[]) => {
    calls.push(`expire ${keys.join(",")}`);
    return Promise.resolve(expires);
  });
  vi.doMock("@agentset/api/api-key", () => ({ expireApiKeys }));
  vi.doMock("@/lib/auth", () => ({ auth: {} }));
  vi.doMock("@agentset/db/client", () => ({ db: {} }));

  const keys = KEYS.map((key) => ({ ...key, label: "Default API Key" }));
  const db = {
    member: {
      findFirst: vi.fn(
        ({ where }: { where: { userId: string; organizationId: string } }) =>
          Promise.resolve(
            role && where.organizationId === "org_a"
              ? { id: "mem_1", role, organizationId: "org_a" }
              : null,
          ),
      ),
    },
    organizationApiKey: {
      findFirst: vi.fn(
        ({
          where,
        }: {
          where: { id?: string; organizationId?: string; label?: string };
        }) =>
          Promise.resolve(
            keys.find(
              (key) =>
                (where.id === undefined || key.id === where.id) &&
                (where.organizationId === undefined ||
                  key.organizationId === where.organizationId) &&
                (where.label === undefined || key.label === where.label),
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

  const { apiKeysRouter } = await import("@/server/api/routers/api-keys");
  const { createCallerFactory } = await import("@/server/api/trpc");
  const caller = createCallerFactory(apiKeysRouter)({
    db,
    session: { user: { id: "user_1" } },
    headers: new Headers(),
  } as never);

  return { caller, db, keys, expireApiKeys, calls };
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.doUnmock("@agentset/api/api-key");
  vi.doUnmock("@/lib/auth");
  vi.doUnmock("@agentset/db/client");
});

describe("apiKey.deleteApiKey", () => {
  it.each<Role>(["admin", "owner"])(
    "deletes a key of the organization for an %s",
    async (role) => {
      const { caller, db, keys, expireApiKeys, calls } = await loadRouter(role);

      await expect(
        caller.deleteApiKey({ orgId: "org_a", id: "key_a" }),
      ).resolves.toEqual({ success: true });

      expect(db.organizationApiKey.delete).toHaveBeenCalledWith({
        where: { id: "key_a" },
      });
      expect(keys.map((key) => key.id)).toEqual(["key_b"]);
      // the cached entry is expired before the row goes
      expect(expireApiKeys).toHaveBeenCalledExactlyOnceWith([
        "agentset_OrgAKey",
      ]);
      expect(calls).toEqual(["expire agentset_OrgAKey", "delete key_a"]);
    },
  );

  it("keeps the key when its cache entry can't be expired", async () => {
    const { caller, db, keys } = await loadRouter("admin", { expires: false });

    await expect(
      caller.deleteApiKey({ orgId: "org_a", id: "key_a" }),
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });

    expect(db.organizationApiKey.delete).not.toHaveBeenCalled();
    expect(keys.map((key) => key.id)).toEqual(["key_a", "key_b"]);
  });

  it("returns not found for a key of another organization", async () => {
    const { caller, db, keys, expireApiKeys } = await loadRouter("admin");

    await expect(
      caller.deleteApiKey({ orgId: "org_a", id: "key_b" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(db.organizationApiKey.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "key_b", organizationId: "org_a" },
      }),
    );
    expect(db.organizationApiKey.delete).not.toHaveBeenCalled();
    expect(keys.map((key) => key.id)).toEqual(["key_a", "key_b"]);
    expect(expireApiKeys).not.toHaveBeenCalled();
  });

  it("rejects members", async () => {
    const { caller, db } = await loadRouter("member");

    await expect(
      caller.deleteApiKey({ orgId: "org_a", id: "key_a" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(db.organizationApiKey.delete).not.toHaveBeenCalled();
  });

  it("rejects users outside the organization", async () => {
    const { caller, db } = await loadRouter("admin");

    await expect(
      caller.deleteApiKey({ orgId: "org_b", id: "key_b" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(db.organizationApiKey.delete).not.toHaveBeenCalled();
  });
});

describe("apiKey.getDefaultApiKey", () => {
  it.each<Role>(["admin", "owner"])(
    "returns the key to an %s",
    async (role) => {
      const { caller } = await loadRouter(role);

      await expect(caller.getDefaultApiKey({ orgId: "org_a" })).resolves.toBe(
        "agentset_OrgAKey",
      );
    },
  );

  it("returns null to members without reading the key", async () => {
    const { caller, db } = await loadRouter("member");

    await expect(
      caller.getDefaultApiKey({ orgId: "org_a" }),
    ).resolves.toBeNull();
    expect(db.organizationApiKey.findFirst).not.toHaveBeenCalled();
  });

  it("rejects users outside the organization", async () => {
    const { caller } = await loadRouter(null);

    await expect(
      caller.getDefaultApiKey({ orgId: "org_a" }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});
