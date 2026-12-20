import { afterEach, describe, expect, it, vi } from "vitest";

import { createFakeRedis } from "@agentset/test-utils/fakes";

const API_KEY = "agentset_AbCdEfGhIjKlMnOp";

const API_KEY_INFO = {
  scope: "all",
  organizationId: "org_1",
  organization: {
    name: "Org",
    plan: "pro",
    apiRatelimit: 600,
    searchLimit: 10000,
    searchUsage: 3,
    totalPages: 1.5,
    pagesLimit: 1000,
  },
};

const NAMESPACE = {
  id: "ns_1",
  name: "Docs",
  slug: "docs",
  organizationId: "org_1",
  embeddingConfig: { provider: "MANAGED_OPENAI", model: "m" },
  vectorStoreConfig: null,
  fileStoreConfig: null,
  demoId: null,
  totalIngestJobs: 1,
  totalDocuments: 2,
  totalPages: 3,
  totalPlaygroundUsage: 0,
  keywordEnabled: false,
  status: "ACTIVE",
  createdAt: new Date("2025-01-01T00:08:00Z"),
  updatedAt: new Date("2025-01-02T00:00:00Z"),
};

const load = async () => {
  vi.resetModules();
  const redis = createFakeRedis();
  // Drizzle RQB: findFirst resolves undefined when nothing matches
  const drizzleDb = {
    query: {
      organizationApiKey: {
        findFirst: vi.fn<
          (args: {
            where: { key: string };
          }) => Promise<typeof API_KEY_INFO | undefined>
        >(({ where }) =>
          Promise.resolve(where.key === API_KEY ? API_KEY_INFO : undefined),
        ),
      },
      namespace: {
        findFirst: vi.fn<() => Promise<typeof NAMESPACE | undefined>>(() =>
          Promise.resolve(NAMESPACE),
        ),
      },
    },
  };
  vi.doMock("../src/redis", () => ({ redis }));
  vi.doMock("@agentset/db/client", () => ({ drizzleDb }));
  vi.doMock("@agentset/db", () => ({
    NamespaceStatus: { ACTIVE: "ACTIVE", DELETING: "DELETING" },
  }));
  const apiKey = await import("../src/api-key");
  const namespaces = await import("../src/services/namespaces/cache");
  const organizations = await import("../src/services/organizations/cache");
  return {
    redis,
    db: drizzleDb.query,
    drizzleDb,
    ...apiKey,
    ...namespaces,
    ...organizations,
  };
};

afterEach(() => {
  vi.restoreAllMocks();
  for (const path of ["../src/redis", "@agentset/db/client", "@agentset/db"]) {
    vi.doUnmock(path);
  }
});

describe("API key info (K1)", () => {
  it("caches under the key's hash, tagged with the organization", async () => {
    const { getApiKeyInfo, redis, db } = await load();

    expect(await getApiKeyInfo(API_KEY)).toEqual(API_KEY_INFO);
    expect(await getApiKeyInfo(API_KEY)).toEqual(API_KEY_INFO);

    expect(db.organizationApiKey.findFirst).toHaveBeenCalledTimes(1);
    const [entry] = redis.keys().filter((key) => key.startsWith("apiKey:"));
    expect(entry).toMatch(/^apiKey:[0-9a-f]{64}$/);
    expect(redis.raw("tag:org:org_1")).toEqual([entry]);
    expect(JSON.stringify(redis.commands)).not.toContain(API_KEY);
  });

  it("doesn't cache unknown keys", async () => {
    const { getApiKeyInfo, redis, db } = await load();

    expect(await getApiKeyInfo("agentset_unknown")).toBeNull();
    expect(await getApiKeyInfo("agentset_unknown")).toBeNull();

    expect(db.organizationApiKey.findFirst).toHaveBeenCalledTimes(2);
    expect(redis.keys()).toEqual([]);
  });

  it("reads deleted keys from the database again (K4)", async () => {
    const { getApiKeyInfo, expireApiKeys, db } = await load();
    await getApiKeyInfo(API_KEY);

    db.organizationApiKey.findFirst.mockResolvedValue(undefined);
    expect(await expireApiKeys([API_KEY])).toBe(true);

    expect(await getApiKeyInfo(API_KEY)).toBeNull();
  });

  it("reloads an organization's keys after it changes (K5)", async () => {
    const { getApiKeyInfo, expireOrganizationCache, db } = await load();
    await getApiKeyInfo(API_KEY);

    const upgraded = {
      ...API_KEY_INFO,
      organization: { ...API_KEY_INFO.organization, apiRatelimit: 6000 },
    };
    db.organizationApiKey.findFirst.mockResolvedValue(upgraded);
    await expireOrganizationCache("org_1");

    expect(await getApiKeyInfo(API_KEY)).toEqual(upgraded);
  });
});

describe("namespace (K2)", () => {
  const key = { namespaceId: "ns_1", organizationId: "org_1" };

  it("serves a cached namespace with Dates and every column (B-4)", async () => {
    const { getCachedNamespace, drizzleDb } = await load();

    await getCachedNamespace(key);
    const cached = await getCachedNamespace(key);

    expect(drizzleDb.query.namespace.findFirst).toHaveBeenCalledTimes(1);
    expect(cached).toEqual(NAMESPACE);
    expect(cached?.createdAt).toBeInstanceOf(Date);
    expect(cached?.updatedAt).toBeInstanceOf(Date);
  });

  it("only loads the active namespace of the organization", async () => {
    const { getCachedNamespace, drizzleDb } = await load();

    await getCachedNamespace(key);

    expect(drizzleDb.query.namespace.findFirst).toHaveBeenCalledWith({
      where: { id: "ns_1", status: "ACTIVE", organizationId: "org_1" },
    });
  });

  it("rejects a cached namespace that isn't active", async () => {
    const { getCachedNamespace, redis, drizzleDb } = await load();
    await redis
      .multi()
      .set("ns:ns_1:org_1", { ...NAMESPACE, status: "DELETING" }, { ex: 300 })
      .exec();
    drizzleDb.query.namespace.findFirst.mockResolvedValue(undefined);

    expect(await getCachedNamespace(key)).toBeNull();
  });

  it("doesn't cache a missing namespace", async () => {
    const { getCachedNamespace, redis, drizzleDb } = await load();
    drizzleDb.query.namespace.findFirst.mockResolvedValue(undefined);

    expect(await getCachedNamespace(key)).toBeNull();
    expect(await getCachedNamespace(key)).toBeNull();

    expect(drizzleDb.query.namespace.findFirst).toHaveBeenCalledTimes(2);
    expect(redis.keys()).toEqual([]);
  });

  it("reloads every cached copy after the namespace changes (K9)", async () => {
    const { getCachedNamespace, expireNamespaceCache, drizzleDb } =
      await load();
    const other = { ...key, organizationId: "org_2" };
    await getCachedNamespace(key);
    await getCachedNamespace(other);

    expect(await expireNamespaceCache(key)).toBe(true);
    await getCachedNamespace(key);
    await getCachedNamespace(other);

    expect(drizzleDb.query.namespace.findFirst).toHaveBeenCalledTimes(4);
  });

  it("reloads the organization's namespaces after it changes (K5)", async () => {
    const { getCachedNamespace, expireOrganizationCache, drizzleDb } =
      await load();
    const other = { ...key, organizationId: "org_2" };
    await getCachedNamespace(key);
    await getCachedNamespace(other);

    await expireOrganizationCache("org_1");
    await getCachedNamespace(key);
    await getCachedNamespace(other);

    expect(drizzleDb.query.namespace.findFirst).toHaveBeenCalledTimes(3);
  });
});
