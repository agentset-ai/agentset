import { afterEach, describe, expect, it, vi } from "vitest";

const MOCKED_MODULES = [
  "@agentset/db/client",
  "@agentset/jobs",
  "@agentset/storage",
  "../src/webhook/emit",
  "../src/services/uploads",
  "@vercel/functions",
];

const loadCreateIngestJob = async (region: "us" | "eu" | undefined) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);

  const job = { id: "job_1", namespaceId: "ns_1" };
  // Drizzle's builders: every chain ends in `.returning()` with these rows
  const builder = (rows: unknown[]) => {
    const chain = {
      set: () => chain,
      values: () => chain,
      where: () => chain,
      returning: () => Promise.resolve(rows),
    };
    return chain;
  };
  const tx = {
    update: vi.fn(() => builder([{ id: "ns_1", organizationId: "org_1" }])),
    insert: vi.fn(() => builder([job])),
  };
  const db = {
    transaction: vi.fn((fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    update: vi.fn(() => builder([{ id: job.id }])),
  };
  const triggerIngestionJob = vi.fn(() => Promise.resolve({ id: "run_1" }));

  vi.doMock("@agentset/db/client", () => ({ drizzleDb: db }));
  vi.doMock("@agentset/jobs", () => ({ triggerIngestionJob }));
  vi.doMock("@agentset/storage", () => ({
    checkFileExists: vi.fn(() => Promise.resolve(true)),
  }));
  vi.doMock("../src/webhook/emit", () => ({
    emitIngestJobWebhook: vi.fn(() => Promise.resolve()),
  }));
  vi.doMock("../src/services/uploads", () => ({
    validateNamespaceFileKey: vi.fn(() => true),
  }));
  vi.doMock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

  const { createIngestJob } =
    await import("../src/services/ingest-jobs/create");
  const { AgentsetApiError } = await import("../src/errors");

  return { createIngestJob, AgentsetApiError, db, triggerIngestionJob };
};

afterEach(() => {
  vi.unstubAllEnvs();
  for (const name of MOCKED_MODULES) vi.doUnmock(name);
});

const baseArgs = {
  plan: "free",
  organizationId: "org_1",
  namespaceId: "ns_1",
};

const crawlPayload = { type: "CRAWL" as const, url: "https://example.com" };
const youtubePayload = {
  type: "YOUTUBE" as const,
  urls: ["https://www.youtube.com/watch?v=abc"],
};
const textPayload = { type: "TEXT" as const, text: "Hello world" };

const makeData = (
  payload: typeof crawlPayload | typeof youtubePayload | typeof textPayload,
) => ({ payload, externalId: null });

describe("createIngestJob on eu", () => {
  it("rejects youtube jobs before creating them", async () => {
    const { createIngestJob, AgentsetApiError, db, triggerIngestionJob } =
      await loadCreateIngestJob("eu");

    const error = await createIngestJob({
      ...baseArgs,
      data: makeData(youtubePayload),
    }).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AgentsetApiError);
    expect(error).toMatchObject({
      code: "bad_request",
      message: "YouTube ingestion is not available in this region.",
    });
    expect(db.transaction).not.toHaveBeenCalled();
    expect(triggerIngestionJob).not.toHaveBeenCalled();
  });

  it.each([
    ["text", textPayload],
    ["crawl", crawlPayload],
  ])("creates %s jobs", async (_label, payload) => {
    const { createIngestJob, db, triggerIngestionJob } =
      await loadCreateIngestJob("eu");

    await createIngestJob({ ...baseArgs, data: makeData(payload) });

    expect(db.transaction).toHaveBeenCalledOnce();
    expect(triggerIngestionJob).toHaveBeenCalledOnce();
  });
});

describe("createIngestJob on us", () => {
  it.each([
    ["crawl", crawlPayload],
    ["youtube", youtubePayload],
  ])("creates %s jobs", async (_label, payload) => {
    const { createIngestJob, db, triggerIngestionJob } =
      await loadCreateIngestJob(undefined);

    await createIngestJob({ ...baseArgs, data: makeData(payload) });

    expect(db.transaction).toHaveBeenCalledOnce();
    expect(triggerIngestionJob).toHaveBeenCalledOnce();
  });
});
