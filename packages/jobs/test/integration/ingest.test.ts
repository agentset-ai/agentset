/**
 * The ingest task (trigger-ingestion-job) on the harness (L4-05): the
 * documents it writes per source type, the counter transactions, the
 * process-document children (US inline payloads, EU ID-only payloads on EU
 * workers), the pages limit of free plans, and failures: a failed child, a
 * missing job, a job deleted while its documents process (R8).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  engineProviders,
  s3Fake,
  stripeFake,
} from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";
import { getRedisJson } from "@agentset/test-utils/redis";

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
  taskRuns,
  webhookEvents,
} from "./harness";
import {
  chunksKey,
  expectedCounters,
  ingestJobRow,
  NAMESPACE_CONFIG,
  namespaceCounters,
  NS,
  ORG,
  organizationCounters,
  partitionResult,
  refusedPartitionError,
  seedWorld,
  START,
  statusOf,
  STRIPE_CUSTOMER,
  UNTOUCHED,
  untouchedCounters,
  vectorNamespace,
  WEBHOOK,
} from "./world";

const TEXT = "Hello from the text job";
const PAYLOAD = { jobId: "job1", organizationId: ORG };

interface DocumentRow {
  id: string;
  name: string | null;
  status: string;
  tenantId: string | null;
  namespaceId: string;
  source: Record<string, unknown>;
  config: Record<string, unknown> | null;
  totalCharacters: number;
  totalChunks: number;
  totalPages: number;
  documentProperties: Record<string, unknown> | null;
  error: string | null;
  failed: boolean;
}

const documentsOf = (jobId: string) =>
  sql<DocumentRow>(
    `SELECT id, name, status, "tenantId", "namespaceId", source, config,
            "totalCharacters", "totalChunks", "totalPages",
            "documentProperties", error, "failedAt" IS NOT NULL AS failed
       FROM document WHERE "ingestJobId" = $1 ORDER BY name`,
    [jobId],
  );

const childRuns = () =>
  taskRuns().filter((run) => run.taskId === "trigger-document-job");

const vectorTexts = (namespace: string, documentId: string) =>
  (engineProviders.stores.get(namespace) ?? [])
    .filter((row) => row.documentId === documentId)
    .map((row) => row.text)
    .sort();

for (const region of ["us", "eu"] as const) {
  describe(`ingest (${region})`, () => {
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
    });

    const textJob = (row: Record<string, unknown> = {}) =>
      ingestJobRow(seed, {
        id: "job1",
        name: "Text job",
        status: "QUEUED",
        tenantId: "tenant1",
        payload: { type: "TEXT", text: TEXT, fileName: "hello.txt" },
        config: { chunkSize: 512, metadata: { topic: "greeting" } },
        ...row,
      });

    describe("a text job", () => {
      beforeEach(async () => {
        await textJob();
        partition.results["/ingest"] = partitionResult({
          chunks: ["hello chunk", "world chunk"],
        });
      });

      it("creates its document, processes it and adds it to the counters", async () => {
        const run = await runTask(jobs.tasks.ingest, PAYLOAD, {
          priority: 7200,
        });

        expect(run.error).toBeUndefined();
        expect(run.output).toEqual({
          ingestionJobId: "job1",
          documentsCreated: 1,
        });

        const [document, ...others] = await documentsOf("job1");
        expect(others).toEqual([]);
        expect(document).toEqual({
          id: expect.any(String),
          name: "hello.txt",
          status: "COMPLETED",
          tenantId: "tenant1",
          namespaceId: NS,
          source: { type: "TEXT", text: TEXT },
          config: null,
          totalCharacters: 2500,
          totalChunks: 2,
          totalPages: 2.5,
          documentProperties: { fileSize: 1234, mimeType: "text/plain" },
          error: null,
          failed: false,
        });
        const documentId = document!.id;
        expect(await statusOf("ingest_job", "job1")).toEqual({
          status: "COMPLETED",
          error: null,
          preProcessingAt: true,
          processingAt: true,
          completedAt: true,
          failedAt: false,
        });

        const expected = expectedCounters({
          totalDocuments: 1,
          totalPages: 2.5,
        });
        expect(await namespaceCounters(NS)).toEqual(expected.namespace);
        expect(await organizationCounters(ORG)).toEqual(expected.organization);
        expect(await untouchedCounters()).toEqual(UNTOUCHED);

        // the chunks are embedded in the tenant's namespace, the batch is gone
        expect(vectorTexts(vectorNamespace(NS, "tenant1"), documentId)).toEqual(
          ["hello chunk", "world chunk"],
        );
        expect(await getRedisJson(`partition:${documentId}:0`)).toBeNull();

        expect(stripeFake.calls).toEqual([
          {
            method: "billing.meterEvents.create",
            args: [
              expect.objectContaining({
                identifier: `doc_${documentId}`,
                payload: { stripe_customer_id: STRIPE_CUSTOMER, value: "3" },
              }),
            ],
          },
        ]);

        const events = await webhookEvents();
        expect(events.map((event) => event.event)).toEqual([
          "document.queued",
          "ingest_job.processing",
          "document.processing",
          "document.ready",
          "ingest_job.ready",
        ]);
        expect(events.every((event) => event.webhookId === WEBHOOK)).toBe(true);
        expect(events.at(-1)!.data).toMatchObject({
          id: "job_job1",
          name: "Text job",
          namespaceId: `ns_${NS}`,
          organizationId: `org_${ORG}`,
          status: "COMPLETED",
          error: null,
        });
        expect(events.at(-2)!.data).toMatchObject({
          id: `doc_${documentId}`,
          organizationId: `org_${ORG}`,
          status: "COMPLETED",
          totalChunks: 2,
          totalPages: 2.5,
        });
      });

      it("triggers process-document with the region's payload and options", async () => {
        await runTask(jobs.tasks.ingest, PAYLOAD, { priority: 7200 });

        const [document] = await documentsOf("job1");
        const documentId = document!.id;
        const [child, ...others] = childRuns();
        expect(others).toEqual([]);
        expect(child!.ok).toBe(true);
        expect(child!.options).toEqual({
          tags: [`doc_${documentId}`],
          priority: 7200,
          ...(region === "eu" && { region: "eu-central-1" }),
        });
        if (region === "eu") {
          expect(child!.payload).toEqual({ documentId, ingestJobId: "job1" });
        } else {
          expect(child!.payload).toMatchObject({
            documentId,
            ingestJob: {
              id: "job1",
              config: { chunkSize: 512, metadata: { topic: "greeting" } },
              namespace: {
                id: NS,
                ...NAMESPACE_CONFIG,
                organization: {
                  id: ORG,
                  plan: "pro",
                  stripeId: STRIPE_CUSTOMER,
                },
              },
            },
          });
          expect(child!.payload).not.toHaveProperty("cleanup");
        }
      });

      it("sends the text to the partition API (EU: by URL, deleted after)", async () => {
        await runTask(jobs.tasks.ingest, PAYLOAD);

        const [document] = await documentsOf("job1");
        const documentId = document!.id;
        const sourceKey = `documents/${documentId}/source.txt`;
        const [request, ...others] = partition.requests;
        expect(others).toEqual([]);
        expect(request!.path).toBe("/ingest");
        expect(request!.body).toMatchObject({
          namespace_id: NS,
          document_id: documentId,
          filename: `${documentId}.txt`,
          chunk_options: { chunk_size: 512 },
          extra_metadata: {
            filename: "hello.txt",
            topic: "greeting",
            tenantId: "tenant1",
            namespaceId: NS,
            documentId,
          },
        });

        const sourceWrites = s3Fake.writes
          .filter((write) => write.key === sourceKey)
          .map((write) => write.op);
        if (region === "eu") {
          expect(request!.body).not.toHaveProperty("text");
          expect(String(request!.body.url)).toContain(sourceKey);
          expect(sourceWrites).toEqual(["put", "delete"]);
        } else {
          expect(request!.body.text).toBe(TEXT);
          expect(request!.body).not.toHaveProperty("url");
          expect(sourceWrites).toEqual([]);
        }
      });
    });

    it.each([
      [
        "FILE",
        {
          type: "FILE",
          fileUrl: "https://files.example.invalid/report.pdf",
          fileName: "report.pdf",
        },
        { type: "FILE", fileUrl: "https://files.example.invalid/report.pdf" },
        "https://files.example.invalid/report.pdf",
      ],
      [
        "MANAGED_FILE",
        {
          type: "MANAGED_FILE",
          key: "uploads/report.pdf",
          fileName: "report.pdf",
        },
        { type: "MANAGED_FILE", key: "uploads/report.pdf" },
        // presigned
        "/uploads/report.pdf?",
      ],
    ])("stores the %s source", async (_type, payload, source, url) => {
      await textJob({ payload, config: null, tenantId: null });
      partition.results["/ingest"] = partitionResult({ totalPages: 4 });

      const run = await runTask(jobs.tasks.ingest, PAYLOAD);

      expect(run.error).toBeUndefined();
      const [document] = await documentsOf("job1");
      expect(document).toMatchObject({
        name: "report.pdf",
        status: "COMPLETED",
        tenantId: null,
        source,
        totalPages: 4,
      });
      const body = partition.requests[0]!.body;
      expect(body.filename).toBe("report.pdf");
      expect(String(body.url)).toContain(url);
      expect(vectorTexts(vectorNamespace(NS), document!.id)).toEqual([
        "first chunk",
        "second chunk",
      ]);
      expect(await namespaceCounters(NS)).toEqual(
        expectedCounters({ totalDocuments: 1, totalPages: 4 }).namespace,
      );
    });

    it("creates a document per batch item with its config", async () => {
      await textJob({
        tenantId: null,
        config: null,
        payload: {
          type: "BATCH",
          items: [
            {
              type: "TEXT",
              text: "Batch text",
              fileName: "a.txt",
              config: { chunkSize: 256 },
            },
            {
              type: "FILE",
              fileUrl: "https://files.example.invalid/b.pdf",
              fileName: "b.pdf",
            },
          ],
        },
      });
      partition.results["/ingest"] = partitionResult({ totalPages: 1 });

      const run = await runTask(jobs.tasks.ingest, PAYLOAD);

      expect(run.output).toEqual({
        ingestionJobId: "job1",
        documentsCreated: 2,
      });
      expect(await documentsOf("job1")).toEqual([
        expect.objectContaining({
          name: "a.txt",
          status: "COMPLETED",
          source: { type: "TEXT", text: "Batch text" },
          config: { chunkSize: 256 },
        }),
        expect.objectContaining({
          name: "b.pdf",
          status: "COMPLETED",
          source: {
            type: "FILE",
            fileUrl: "https://files.example.invalid/b.pdf",
          },
          config: null,
        }),
      ]);
      const chunkOptions = partition.requests
        .map((request) => JSON.stringify(request.body.chunk_options ?? null))
        .sort();
      expect(chunkOptions).toEqual(["null", '{"chunk_size":256}']);

      const expected = expectedCounters({ totalDocuments: 2, totalPages: 2 });
      expect(await namespaceCounters(NS)).toEqual(expected.namespace);
      expect(await organizationCounters(ORG)).toEqual(expected.organization);
      expect((await webhookEvents()).map((event) => event.event)).toEqual([
        "document.queued",
        "document.queued",
        "ingest_job.processing",
        "document.processing",
        "document.ready",
        "document.processing",
        "document.ready",
        "ingest_job.ready",
      ]);
    });

    describe("a crawl on a free plan", () => {
      const pages = [
        { id: "crawl1", path: "a", characters: 1500 },
        // over the 2 available pages after crawl1
        { id: "crawl2", path: "b", characters: 1000 },
        { id: "crawl3", path: "c", characters: 250 },
      ];

      beforeEach(async () => {
        await sql(
          `UPDATE organization
              SET plan = 'free', "pagesLimit" = 3, "totalPages" = 1
            WHERE id = $1`,
          [ORG],
        );
        await textJob({
          tenantId: null,
          config: null,
          payload: {
            type: "CRAWL",
            url: "https://docs.example.invalid",
            maxDepth: 2,
            limit: 10,
          },
        });
        partition.results["/crawl"] = () => ({
          status: 200,
          documents: pages.map((page) => ({
            id: page.id,
            url: `https://docs.example.invalid/${page.path}`,
            total_bytes: 100,
            total_characters: page.characters,
            total_chunks: 1,
          })),
        });
        for (const page of pages) {
          s3Fake.put(
            harnessS3Bucket(),
            chunksKey(NS, page.id),
            JSON.stringify({
              total_chunks: 1,
              total_characters: page.characters,
              metadata: {
                page_url: `https://docs.example.invalid/${page.path}`,
                page_title: `Page ${page.path}`,
                page_description: `About ${page.path}`,
                page_language: "en",
              },
              chunks: [
                {
                  id: `${page.id}_chunk`,
                  text: `crawled page ${page.path}`,
                  metadata: { sequence_number: 0 },
                },
              ],
            }),
          );
        }
      });

      it("fails the pages over the limit and processes the rest", async () => {
        const run = await runTask(jobs.tasks.ingest, PAYLOAD);

        expect(run.error).toBeUndefined();
        expect(run.output).toEqual({
          ingestionJobId: "job1",
          documentsCreated: 2,
        });
        expect(partition.requests).toEqual([
          {
            path: "/crawl",
            body: expect.objectContaining({
              url: "https://docs.example.invalid",
              namespace_id: NS,
              crawl_options: { max_depth: 2, limit: 10 },
            }),
          },
        ]);

        const crawled = (path: string) => ({
          type: "CRAWLED_PAGE",
          title: `Page ${path}`,
          description: `About ${path}`,
          language: "en",
        });
        expect(await documentsOf("job1")).toEqual([
          expect.objectContaining({
            id: "crawl1",
            status: "COMPLETED",
            source: crawled("a"),
            totalPages: 1.5,
            documentProperties: { fileSize: 100, mimeType: "text/html" },
          }),
          expect.objectContaining({
            id: "crawl2",
            status: "FAILED",
            source: { type: "CRAWLED_PAGE" },
            error: "Pages limit exceeded",
            failed: true,
          }),
          expect.objectContaining({
            id: "crawl3",
            status: "COMPLETED",
            source: crawled("c"),
            totalPages: 0.25,
          }),
        ]);
        expect(await statusOf("ingest_job", "job1")).toMatchObject({
          status: "FAILED",
          error: "1 document(s) exceeded pages limit",
          completedAt: false,
          failedAt: true,
        });
        expect(childRuns().map((child) => child.ok)).toEqual([true, true]);

        // only the queued pages count
        expect(await namespaceCounters(NS)).toEqual(
          expectedCounters({ totalDocuments: 2, totalPages: 1.75 }).namespace,
        );
        expect(await organizationCounters(ORG)).toEqual({
          ...expectedCounters({ totalDocuments: 2 }).organization,
          totalPages: 1 + 1.75,
        });
        // free plans are not metered
        expect(stripeFake.calls).toEqual([]);
        expect((await webhookEvents()).map((event) => event.event)).toEqual([
          "ingest_job.processing",
          "document.processing",
          "document.ready",
          "document.processing",
          "document.ready",
          "ingest_job.error",
        ]);
      });
    });

    if (region === "us") {
      it("creates the videos of a YouTube job", async () => {
        await textJob({
          tenantId: null,
          config: null,
          payload: {
            type: "YOUTUBE",
            urls: ["https://www.youtube.com/watch?v=video1"],
          },
        });
        partition.results["/youtube"] = () => ({
          status: 200,
          documents: [
            {
              id: "yt1",
              video_id: "video1",
              title: "Video one",
              total_bytes: 300,
              total_characters: 3000,
              total_chunks: 1,
            },
          ],
        });
        s3Fake.put(
          harnessS3Bucket(),
          chunksKey(NS, "yt1"),
          JSON.stringify({
            id: "yt1",
            total_chunks: 1,
            total_characters: 3000,
            metadata: {
              youtube_id: "video1",
              youtube_title: "Video one",
              youtube_description: "A video",
              youtube_duration: 95,
            },
            chunks: [
              {
                id: "yt1_chunk",
                text: "video transcript",
                metadata: { sequence_number: 0 },
              },
            ],
          }),
        );

        const run = await runTask(jobs.tasks.ingest, PAYLOAD);

        expect(run.error).toBeUndefined();
        expect(await documentsOf("job1")).toEqual([
          expect.objectContaining({
            id: "yt1",
            name: "Video one",
            status: "COMPLETED",
            source: { type: "YOUTUBE_VIDEO", videoId: "video1", duration: 95 },
            totalPages: 3,
            documentProperties: { fileSize: 300, mimeType: "text/markdown" },
          }),
        ]);
        expect(await namespaceCounters(NS)).toEqual(
          expectedCounters({ totalDocuments: 1, totalPages: 3 }).namespace,
        );
        expect((await webhookEvents()).map((event) => event.event)).toEqual([
          "document.queued",
          "ingest_job.processing",
          "document.processing",
          "document.ready",
          "ingest_job.ready",
        ]);
      });
    } else {
      it("refuses a YouTube job", async () => {
        await textJob({
          payload: {
            type: "YOUTUBE",
            urls: ["https://www.youtube.com/watch?v=video1"],
          },
        });

        const run = await runTask(jobs.tasks.ingest, PAYLOAD);

        const message = "This ingest source is not available in this region";
        expect(run.ok).toBe(false);
        expect((run.error as Error).message).toBe(message);
        expect(run.hookError).toBeUndefined();
        expect(await statusOf("ingest_job", "job1")).toMatchObject({
          status: "FAILED",
          error: message,
          failedAt: true,
        });
        expect(partition.requests).toEqual([]);
        expect(await documentsOf("job1")).toEqual([]);
        expect(await namespaceCounters(NS)).toEqual(
          expectedCounters().namespace,
        );
        expect(await webhookEvents()).toEqual([
          {
            webhookId: WEBHOOK,
            event: "ingest_job.error",
            data: expect.objectContaining({ id: "job_job1", error: message }),
          },
        ]);
      });
    }

    it("fails the job when a document fails", async () => {
      await textJob();
      partition.status = 500;

      const run = await runTask(jobs.tasks.ingest, PAYLOAD);

      // the job itself completes its run; its status records the failure
      expect(run.error).toBeUndefined();
      const [document] = await documentsOf("job1");
      expect(document).toMatchObject({
        status: "FAILED",
        error: refusedPartitionError(region, 500),
        failed: true,
      });
      const [child] = childRuns();
      expect(child!.ok).toBe(false);
      expect(child!.hookError).toBeUndefined();
      expect(await statusOf("ingest_job", "job1")).toMatchObject({
        status: "FAILED",
        error: "Failed to process documents",
        completedAt: false,
        failedAt: true,
      });

      const expected = expectedCounters({ totalDocuments: 1 });
      expect(await namespaceCounters(NS)).toEqual(expected.namespace);
      expect(await organizationCounters(ORG)).toEqual(expected.organization);
      expect(stripeFake.calls).toEqual([]);
      expect((await webhookEvents()).map((event) => event.event)).toEqual([
        "document.queued",
        "ingest_job.processing",
        "document.processing",
        "document.error",
        "ingest_job.error",
      ]);
      // EU: the text source is gone even though partitioning failed
      expect(
        s3Fake.has(harnessS3Bucket(), `documents/${document!.id}/source.txt`),
      ).toBe(false);
    });

    it("skips the failure hook of a missing job", async () => {
      const run = await runTask(jobs.tasks.ingest, PAYLOAD);

      expect(run.ok).toBe(false);
      expect((run.error as Error).message).toBe("Ingestion job not found");
      expect(run.hookError).toBeUndefined();
      expect(await webhookEvents()).toEqual([]);
      expect(await namespaceCounters(NS)).toEqual(expectedCounters().namespace);
    });

    it("fails without adding the pages when the job is deleted while its documents process (R8)", async () => {
      await textJob();
      partition.results["/ingest"] = partitionResult();
      // the documents' processing is the job's wait
      duringNextWait(() => sql(`DELETE FROM ingest_job WHERE id = 'job1'`));

      const run = await runTask(jobs.tasks.ingest, PAYLOAD);

      expect(run.ok).toBe(false);
      expect((run.error as Error).message).toBe("Ingestion job not found");
      expect(run.hookError).toBeUndefined();
      expect(childRuns().map((child) => child.ok)).toEqual([true]);
      // the documents were counted before; their pages never are
      expect(await namespaceCounters(NS)).toEqual(
        expectedCounters({ totalDocuments: 1 }).namespace,
      );
      expect(await organizationCounters(ORG)).toEqual(
        expectedCounters({ totalDocuments: 1 }).organization,
      );
      expect(await organizationCounters(ORG)).toMatchObject({
        totalPages: START.totalPages,
      });
    });
  });
}
