/**
 * process-document (trigger-document-job) on the harness (L4-05): the
 * payload union (EU also takes IDs only and loads the ingest job), a
 * re-process that cleans the old vectors, crawled pages from S3, and the
 * failures that keep Prisma's semantics: a missing document or ingest job,
 * a document deleted while it is partitioned (R8).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  engineProviders,
  s3Fake,
  stripeFake,
} from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";

import type { Jobs } from "./harness";
import type { Seeder } from "./world";
import {
  duringNextWait,
  harnessS3Bucket,
  loadJobs,
  partition,
  resetRuntime,
  runTask,
  sql,
  webhookEvents,
} from "./harness";
import {
  chunksKey,
  documentRow,
  EU_FAILED_MESSAGE,
  ingestJobRow,
  INLINE_INGEST_JOB,
  NS,
  ORG,
  partitionResult,
  seedWorld,
  statusOf,
  STRIPE_CUSTOMER,
  vectorNamespace,
  WEBHOOK,
} from "./world";

const vectorRows = (namespace: string) =>
  (engineProviders.stores.get(namespace) ?? [])
    .map((row) => `${String(row.documentId)}:${row.text}`)
    .sort();

const documentOf = async (id: string) =>
  (
    await sql<{
      status: string;
      totalPages: number;
      totalChunks: number;
      totalTokens: number;
      source: Record<string, unknown>;
      error: string | null;
    }>(
      `SELECT status, "totalPages", "totalChunks", "totalTokens", source, error
         FROM document WHERE id = $1`,
      [id],
    )
  )[0];

for (const region of ["us", "eu"] as const) {
  describe(`process-document (${region})`, () => {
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
      await ingestJobRow(seed, {
        id: "job1",
        status: "PROCESSING",
        config: { metadata: { topic: "stored" } },
      });
      await documentRow(seed, {
        id: "doc1",
        ingestJobId: "job1",
        status: "QUEUED",
        completedAt: null,
        name: "doc.txt",
        source: { type: "TEXT", text: "Document text" },
      });
    });

    const inlinePayload = { documentId: "doc1", ingestJob: INLINE_INGEST_JOB };
    const idPayload = { documentId: "doc1", ingestJobId: "job1" };

    it("processes an inline payload", async () => {
      partition.results["/ingest"] = partitionResult({ totalPages: 2 });

      const run = await runTask(jobs.tasks.processDocument, inlinePayload);

      expect(run.error).toBeUndefined();
      expect(run.output).toEqual({
        documentId: "doc1",
        totalPages: 2,
        totalTokens: expect.any(Number),
        totalChunks: 2,
        meterSuccess: true,
        pagesDelta: 2,
      });
      // the inline ingest job's config is the one used
      expect(partition.requests[0]!.body.extra_metadata).toMatchObject({
        topic: "inline",
      });
      expect(await documentOf("doc1")).toMatchObject({
        status: "COMPLETED",
        totalPages: 2,
        totalChunks: 2,
        error: null,
      });
      expect(vectorRows(vectorNamespace())).toEqual([
        "doc1:first chunk",
        "doc1:second chunk",
      ]);
      expect((await webhookEvents()).map((event) => event.event)).toEqual([
        "document.processing",
        "document.ready",
      ]);
    });

    if (region === "eu") {
      it("loads the ingest job of an ID-only payload", async () => {
        partition.results["/ingest"] = partitionResult({ totalPages: 2 });

        const run = await runTask(jobs.tasks.processDocument, idPayload);

        expect(run.error).toBeUndefined();
        expect(run.output).toMatchObject({ meterSuccess: true, pagesDelta: 2 });
        expect(partition.requests[0]!.body.extra_metadata).toMatchObject({
          topic: "stored",
        });
        expect(stripeFake.calls).toEqual([
          {
            method: "billing.meterEvents.create",
            args: [
              expect.objectContaining({
                identifier: "doc_doc1",
                payload: { stripe_customer_id: STRIPE_CUSTOMER, value: "2" },
              }),
            ],
          },
        ]);
      });

      it("fails an ID-only payload whose ingest job is gone", async () => {
        // its documents go with it
        await sql(`DELETE FROM ingest_job WHERE id = 'job1'`);

        const run = await runTask(jobs.tasks.processDocument, idPayload);

        expect(run.ok).toBe(false);
        expect((run.error as Error).message).toBe("Ingest job not found");
        // the failure hook skips the missing document
        expect(run.hookError).toBeUndefined();
        expect(await webhookEvents()).toEqual([]);
      });

      it("stores the failure of a missing ingest job on the document", async () => {
        await ingestJobRow(seed, { id: "job2" });
        await sql(
          `UPDATE document SET "ingestJobId" = 'job2' WHERE id = 'doc1'`,
        );
        await sql(`DELETE FROM ingest_job WHERE id = 'job1'`);

        const run = await runTask(jobs.tasks.processDocument, idPayload);

        expect((run.error as Error).message).toBe("Ingest job not found");
        expect(run.hookError).toBeUndefined();
        expect(await statusOf("document", "doc1")).toMatchObject({
          status: "FAILED",
          error: "Ingest job not found",
          failedAt: true,
        });
        // the organization comes from the document's namespace
        expect(await webhookEvents()).toEqual([
          {
            webhookId: WEBHOOK,
            event: "document.error",
            data: expect.objectContaining({
              id: "doc_doc1",
              organizationId: `org_${ORG}`,
              status: "FAILED",
            }),
          },
        ]);
      });
    } else {
      it("refuses an ID-only payload", async () => {
        await expect(
          runTask(jobs.tasks.processDocument, idPayload),
        ).rejects.toThrow();
      });
    }

    it("re-processes a document: old vectors go, pages change by the delta, no metering", async () => {
      await sql(
        `UPDATE document SET status = 'QUEUED', "totalPages" = 5 WHERE id = 'doc1'`,
      );
      engineProviders.seedTurbopuffer(`as_${NS}`, [
        { id: "old1", text: "old chunk", documentId: "doc1" },
        { id: "keep1", text: "other chunk", documentId: "doc9" },
      ]);
      partition.results["/ingest"] = partitionResult({ totalPages: 3 });

      const run = await runTask(jobs.tasks.processDocument, {
        ...inlinePayload,
        cleanup: true,
      });

      expect(run.output).toMatchObject({
        totalPages: 3,
        meterSuccess: null,
        pagesDelta: -2,
      });
      expect(vectorRows(vectorNamespace())).toEqual([
        "doc1:first chunk",
        "doc1:second chunk",
        "doc9:other chunk",
      ]);
      expect(stripeFake.calls).toEqual([]);
    });

    it("processes a crawled page from its S3 chunks", async () => {
      await documentRow(seed, {
        id: "page1",
        ingestJobId: "job1",
        status: "QUEUED",
        completedAt: null,
        source: { type: "CRAWLED_PAGE" },
        totalPages: 1.5,
      });
      s3Fake.put(
        harnessS3Bucket(),
        chunksKey(NS, "page1"),
        JSON.stringify({
          total_chunks: 1,
          total_characters: 1500,
          metadata: {
            page_url: "https://docs.example.invalid/a",
            page_title: "Page a",
          },
          chunks: [
            { id: "c1", text: "page text", metadata: { sequence_number: 0 } },
          ],
        }),
      );

      const run = await runTask(jobs.tasks.processDocument, {
        documentId: "page1",
        ingestJob: INLINE_INGEST_JOB,
      });

      expect(run.output).toMatchObject({ totalPages: 1.5, pagesDelta: 1.5 });
      expect(partition.requests).toEqual([]);
      expect(await documentOf("page1")).toMatchObject({
        status: "COMPLETED",
        source: { type: "CRAWLED_PAGE", title: "Page a" },
      });
      // crawled metadata carries no documentId; the row id has it
      expect(
        engineProviders.stores.get(vectorNamespace())?.map((row) => row.id),
      ).toEqual(["page1#c1"]);
    });

    it("fails a crawled page without its S3 chunks", async () => {
      await documentRow(seed, {
        id: "page1",
        ingestJobId: "job1",
        status: "QUEUED",
        source: { type: "CRAWLED_PAGE" },
      });

      const run = await runTask(jobs.tasks.processDocument, {
        documentId: "page1",
        ingestJob: INLINE_INGEST_JOB,
      });

      expect((run.error as Error).message).toBe("Document JSON not found");
      expect(await statusOf("document", "page1")).toMatchObject({
        status: "FAILED",
        error: "Document JSON not found",
      });
    });

    it("fails with the status of a partition API error page, calling it once", async () => {
      partition.response = () =>
        new Response("<html><body>502 Bad Gateway</body></html>", {
          status: 502,
          headers: { "content-type": "text/html" },
        });

      const run = await runTask(jobs.tasks.processDocument, inlinePayload);

      const message = "Partition API /ingest returned HTTP 502: non-JSON body";
      expect(run.error).toMatchObject({
        name: "PartitionApiError",
        status: 502,
        // EU run errors keep the name, status and IDs
        message:
          region === "eu"
            ? "Task failed (status=502, documentId=doc1)"
            : message,
      });
      expect(partition.requests.map((request) => request.path)).toEqual([
        "/ingest",
      ]);
      expect(await statusOf("document", "doc1")).toMatchObject({
        status: "FAILED",
        error: region === "eu" ? EU_FAILED_MESSAGE : message,
      });
    });

    it("skips the failure hook of a missing document", async () => {
      const run = await runTask(jobs.tasks.processDocument, {
        documentId: "missing",
        ingestJob: INLINE_INGEST_JOB,
      });

      expect(run.ok).toBe(false);
      expect((run.error as Error).message).toBe("Document not found");
      expect(run.hookError).toBeUndefined();
      expect(await webhookEvents()).toEqual([]);
    });

    it("fails when the document is deleted while it is partitioned (R8)", async () => {
      partition.results["/ingest"] = partitionResult();
      duringNextWait(() => sql(`DELETE FROM document WHERE id = 'doc1'`));

      const run = await runTask(jobs.tasks.processDocument, inlinePayload);

      expect(run.ok).toBe(false);
      expect((run.error as Error).message).toBe("Document not found");
      expect(run.hookError).toBeUndefined();
      expect(engineProviders.stores.get(vectorNamespace())).toBeUndefined();
      expect(stripeFake.calls).toEqual([]);
    });
  });
}
