/**
 * B-11: hosting updates merge the rerank fields onto the stored config and
 * the defaults, so the stored config always parses as the output schema's
 * `rerankConfig` (a stored `{limit}` without `model` answered 422 on every
 * read). The database is a fake.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import { vercelFunctionsMock } from "@agentset/test-utils/fakes";
import { importForRegion } from "@agentset/test-utils/region";

type Region = "us" | "eu";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  // drizzleDb.update(hosting).set(values).where(...).returning()
  set: vi.fn((values: Record<string, unknown>) => ({
    where: () => ({
      returning: () => Promise.resolve([{ id: "hosting1", ...values }]),
    }),
  })),
}));

const load = (region: Region) =>
  importForRegion(
    region,
    async () => {
      vi.doMock("@vercel/functions", vercelFunctionsMock);
      vi.doMock("@agentset/db/client", () => ({
        drizzleDb: {
          query: { hosting: { findFirst: mocks.findFirst } },
          update: () => ({ set: mocks.set }),
        },
      }));
      vi.doMock("@agentset/storage", () => ({
        uploadImage: vi.fn(),
        deleteAsset: vi.fn(),
      }));

      return {
        ...(await import("../src/services/hosting/update")),
        ...(await import("@agentset/api-contract/schemas/hosting")),
        ...(await import("@agentset/validation")),
      };
    },
    { env: "harness" },
  );

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.doUnmock("@vercel/functions");
  vi.doUnmock("@agentset/db/client");
  vi.doUnmock("@agentset/storage");
});

const stored = (rerankConfig: unknown) => {
  mocks.findFirst.mockResolvedValue({
    id: "hosting1",
    namespaceId: "ns1",
    logo: null,
    ogImage: null,
    rerankConfig,
  });
};

const writtenRerankConfig = () =>
  (mocks.set.mock.calls[0]![0] as { rerankConfig: unknown }).rerankConfig;

describe.each<Region>(["us", "eu"])("mergeRerankConfig (%s)", (region) => {
  it("puts the default model under a limit set on a missing config", async () => {
    const { mergeRerankConfig, DEFAULT_RERANKER } = await load(region);
    expect(mergeRerankConfig(null, { rerankLimit: 5 })).toEqual({
      model: DEFAULT_RERANKER,
      limit: 5,
    });
  });

  it("keeps a missing config missing when no rerank field is set", async () => {
    const { mergeRerankConfig } = await load(region);
    expect(mergeRerankConfig(null, {})).toBeNull();
  });

  it("stores a model set alone as before (the limit defaults on read)", async () => {
    const { mergeRerankConfig } = await load(region);
    expect(
      mergeRerankConfig(null, { rerankModel: "cohere:rerank-v4.0-fast" }),
    ).toEqual({ model: "cohere:rerank-v4.0-fast" });
  });

  it("merges onto the stored config", async () => {
    const { mergeRerankConfig } = await load(region);
    const config = { model: "cohere:rerank-v4.0-fast", limit: 7 } as const;
    expect(mergeRerankConfig(config, { rerankLimit: 3 })).toEqual({
      model: "cohere:rerank-v4.0-fast",
      limit: 3,
    });
    expect(
      mergeRerankConfig(config, { rerankModel: "cohere:rerank-v4.0-pro" }),
    ).toEqual({ model: "cohere:rerank-v4.0-pro", limit: 7 });
    expect(mergeRerankConfig(config, {})).toEqual(config);
  });

  it("gives a config stored without a model the default one", async () => {
    const { mergeRerankConfig, DEFAULT_RERANKER } = await load(region);
    expect(mergeRerankConfig({ limit: 4 }, {})).toEqual({
      model: DEFAULT_RERANKER,
      limit: 4,
    });
    expect(mergeRerankConfig({}, {})).toEqual({ model: DEFAULT_RERANKER });
  });
});

describe.each<Region>(["us", "eu"])("updateHosting (%s)", (region) => {
  it("stores a rerankLimit sent alone so the hosting still parses", async () => {
    const { updateHosting, HostingSchema, DEFAULT_RERANKER } =
      await load(region);
    stored(null);

    await updateHosting({ namespaceId: "ns1", input: { rerankLimit: 5 } });

    const config = writtenRerankConfig();
    expect(config).toEqual({ model: DEFAULT_RERANKER, limit: 5 });
    expect(HostingSchema.shape.rerankConfig.parse(config)).toEqual({
      model: DEFAULT_RERANKER,
      limit: 5,
    });
  });

  it("repairs a config stored without a model on any update", async () => {
    const { updateHosting, DEFAULT_RERANKER } = await load(region);
    stored({ limit: 5 });

    await updateHosting({ namespaceId: "ns1", input: { title: "Docs" } });

    expect(writtenRerankConfig()).toEqual({
      model: DEFAULT_RERANKER,
      limit: 5,
    });
  });

  it("writes SQL NULL when no config was stored and none is set", async () => {
    const { updateHosting } = await load(region);
    stored(null);

    await updateHosting({ namespaceId: "ns1", input: { title: "Docs" } });

    // Drizzle writes null to a jsonb column as SQL NULL (Prisma.DbNull)
    expect(writtenRerankConfig()).toBeNull();
  });
});
