/**
 * The failure message the onFailure hooks store and send (moved here from
 * the Prisma-mocked unit test in L4-05): US keeps the error's message, EU
 * only the fixed job messages, else a generic one.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { truncateAll } from "@agentset/test-utils/pg";

import type { Jobs } from "./harness";
import type { Seeder } from "./world";
import {
  loadJobs,
  resetRuntime,
  runFailureHook,
  webhookEvents,
} from "./harness";
import {
  documentRow,
  ingestJobRow,
  INLINE_INGEST_JOB,
  NS,
  ORG,
  seedWorld,
  statusOf,
  WEBHOOK,
} from "./world";

const FAILED_MESSAGE =
  "Processing failed. Please try again, or contact support if it keeps happening.";

const contentError = () =>
  Object.assign(new Error("Invalid input: chunk text from the document"), {
    name: "APICallError",
    status: 400,
  });

// US jobs carry the ingest job inline; EU jobs carry its ID
const DOCUMENT_PAYLOADS = {
  us: { documentId: "doc1", ingestJob: INLINE_INGEST_JOB },
  eu: { documentId: "doc1", ingestJobId: "job1" },
};

describe.each([
  ["us", "Invalid input: chunk text from the document"],
  ["eu", FAILED_MESSAGE],
] as const)("task failure messages (%s)", (region, expected) => {
  let jobs: Jobs;
  let seed: Seeder;

  beforeAll(async () => {
    jobs = await loadJobs(region);
  });
  afterAll(() => jobs.dispose());

  beforeEach(async () => {
    await truncateAll();
    await resetRuntime();
    seed = await seedWorld();
    await ingestJobRow(seed, { id: "job1", status: "PROCESSING" });
    await documentRow(seed, {
      id: "doc1",
      ingestJobId: "job1",
      status: "PROCESSING",
      completedAt: null,
    });
  });

  // on EU the hooks receive the error the sanitized run threw
  const runError = (error: Error, context: Record<string, string>) =>
    region === "eu" ? jobs.errors.sanitizeTaskError(error, context) : error;

  it("stores the message on the document and its error webhook", async () => {
    await runFailureHook(
      jobs.tasks.processDocument,
      DOCUMENT_PAYLOADS[region],
      runError(contentError(), { documentId: "doc1" }),
    );

    expect(await statusOf("document", "doc1")).toMatchObject({
      status: "FAILED",
      error: expected,
      failedAt: true,
    });
    expect(await webhookEvents()).toEqual([
      {
        webhookId: WEBHOOK,
        event: "document.error",
        data: expect.objectContaining({
          id: "doc_doc1",
          namespaceId: `ns_${NS}`,
          organizationId: `org_${ORG}`,
          status: "FAILED",
          error: expected,
        }),
      },
    ]);
  });

  it("stores the message on the ingest job and its error webhook", async () => {
    await runFailureHook(
      jobs.tasks.ingest,
      { jobId: "job1", organizationId: ORG },
      runError(contentError(), { jobId: "job1" }),
    );

    expect(await statusOf("ingest_job", "job1")).toMatchObject({
      status: "FAILED",
      error: expected,
      failedAt: true,
    });
    expect(await webhookEvents()).toEqual([
      {
        webhookId: WEBHOOK,
        event: "ingest_job.error",
        data: expect.objectContaining({
          id: "job_job1",
          organizationId: `org_${ORG}`,
          status: "FAILED",
          error: expected,
        }),
      },
    ]);
  });

  it("stores the message on the re-ingested job", async () => {
    await runFailureHook(
      jobs.tasks.reIngest,
      { jobId: "job1" },
      runError(contentError(), { jobId: "job1" }),
    );

    expect(await statusOf("ingest_job", "job1")).toMatchObject({
      status: "FAILED",
      error: expected,
    });
    expect(await webhookEvents()).toEqual([]);
  });

  it("keeps the fixed partition error message", async () => {
    await runFailureHook(
      jobs.tasks.processDocument,
      DOCUMENT_PAYLOADS[region],
      runError(new Error("Partition Error"), { documentId: "doc1" }),
    );

    expect(await statusOf("document", "doc1")).toMatchObject({
      status: "FAILED",
      error: "Partition Error",
    });
  });

  it("skips rows that are gone", async () => {
    const error = runError(contentError(), { jobId: "missing" });

    await runFailureHook(
      jobs.tasks.processDocument,
      { ...DOCUMENT_PAYLOADS[region], documentId: "missing" },
      error,
    );
    await runFailureHook(
      jobs.tasks.ingest,
      { jobId: "missing", organizationId: ORG },
      error,
    );
    await runFailureHook(jobs.tasks.reIngest, { jobId: "missing" }, error);

    expect(await webhookEvents()).toEqual([]);
    expect(await statusOf("ingest_job", "job1")).toMatchObject({
      status: "PROCESSING",
    });
  });
});
