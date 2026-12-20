import { afterEach, describe, expect, it, vi } from "vitest";

// the REST boundary's region checks: packages/api/test/orpc/api-key-region.test.ts

type Region = "us" | "eu" | undefined;

const US_KEY = "agentset_AbCdEfGhIjKlMnOp";
const EU_KEY = "agentset_eu_AbCdEfGhIjKlMnOp";

const importKeyRegion = async (region: Region) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  return import("@agentset/api/api-key-region");
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.doUnmock("@agentset/db/client");
});

describe("API key prefix", () => {
  it.each<[Region, string]>([
    [undefined, "agentset_"],
    ["us", "agentset_"],
    ["eu", "agentset_eu_"],
  ])("uses the %s prefix", async (region, prefix) => {
    const { API_KEY_PREFIX } = await importKeyRegion(region);

    expect(API_KEY_PREFIX).toBe(prefix);
  });

  it.each<[Region, string]>([
    ["us", "agentset_"],
    ["eu", "agentset_eu_"],
  ])("creates %s keys with the region prefix", async (region, prefix) => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
    // drizzleDb.insert(table).values(row).returning()
    const insert = () => ({
      values: (row: { key: string }) => ({
        returning: () => Promise.resolve([{ id: "key_1", ...row }]),
      }),
    });
    vi.doMock("@agentset/db/client", () => ({ drizzleDb: { insert } }));

    const { createApiKey } =
      await import("@agentset/api/services/api-key/create");
    const apiKey = await createApiKey({
      organizationId: "org_1",
      label: "Default API Key",
      scope: "all",
    });

    expect(apiKey.key.startsWith(prefix)).toBe(true);
    expect(apiKey.key).toMatch(new RegExp(`^${prefix}[A-Za-z]{16}$`));
  });
});

describe("getApiKeyRegionError", () => {
  it("accepts us keys and rejects eu keys on us", async () => {
    const { getApiKeyRegionError } = await importKeyRegion("us");

    expect(getApiKeyRegionError(US_KEY)).toBeNull();
    expect(getApiKeyRegionError("not-a-prefixed-key")).toBeNull();
    expect(getApiKeyRegionError(EU_KEY)).toBe(
      "This API key belongs to the EU region; use https://api.eu.agentset.ai",
    );
  });

  it("accepts eu keys and rejects us keys on eu", async () => {
    const { getApiKeyRegionError } = await importKeyRegion("eu");

    expect(getApiKeyRegionError(EU_KEY)).toBeNull();
    expect(getApiKeyRegionError("not-a-prefixed-key")).toBeNull();
    expect(getApiKeyRegionError(US_KEY)).toBe(
      "This API key belongs to the US region; use https://api.agentset.ai",
    );
  });
});
