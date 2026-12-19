import { afterEach, describe, expect, it, vi } from "vitest";

type Region = "us" | "eu";

const loadCreate = async (region: Region) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  const create = vi.fn(({ data }: { data: { key: string } }) =>
    Promise.resolve({ id: "key_1", ...data }),
  );
  vi.doMock("@agentset/db/client", () => ({
    db: { organizationApiKey: { create } },
  }));
  vi.doMock("next/cache", () => ({ revalidateTag: vi.fn() }));

  const { createApiKey } = await import("@/services/api-key/create");
  const newKey = async () =>
    (
      await createApiKey({
        organizationId: "org_1",
        label: "Default API Key",
        scope: "all",
      })
    ).key;

  return { newKey };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.doUnmock("@agentset/db/client");
  vi.doUnmock("next/cache");
});

describe("API key format", () => {
  it.each<[Region, string]>([
    ["us", "agentset_"],
    ["eu", "agentset_eu_"],
  ])("keeps the %s prefix, length and alphabet", async (region, prefix) => {
    const { newKey } = await loadCreate(region);

    for (let i = 0; i < 50; i++) {
      expect(await newKey()).toMatch(new RegExp(`^${prefix}[A-Za-z]{16}$`));
    }
  });

  it("generates distinct keys", async () => {
    const { newKey } = await loadCreate("us");

    const keys = new Set<string>();
    for (let i = 0; i < 500; i++) keys.add(await newKey());

    expect(keys.size).toBe(500);
  });

  it("draws characters from crypto.getRandomValues", async () => {
    const mathRandom = vi.spyOn(Math, "random");
    const getRandomValues = vi.spyOn(crypto, "getRandomValues");
    const { newKey } = await loadCreate("us");

    await newKey();

    expect(getRandomValues).toHaveBeenCalled();
    expect(mathRandom).not.toHaveBeenCalled();
  });

  it("maps bytes evenly and skips the ones past the last full alphabet cycle", async () => {
    // 208 = 4 * 52: bytes 208-255 would favor the first 48 characters
    const bytes = [208, 255, 0, 51, 52, 207, ...Array<number>(12).fill(1)];
    vi.spyOn(crypto, "getRandomValues").mockImplementation(((
      array: Uint8Array,
    ) => {
      array.set(bytes.splice(0, array.length));
      return array;
    }) as typeof crypto.getRandomValues);
    const { newKey } = await loadCreate("us");

    // 0 and 52 -> "A", 51 and 207 -> "z", 1 -> "B"
    expect(await newKey()).toBe(`agentset_AzAz${"B".repeat(12)}`);
  });
});
