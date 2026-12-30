/**
 * re-ingest-job on the harness (L4-05): every document of the job (and only
 * those) is queued for resync and re-processed with cleanup, the pages
 * change by the documents' deltas (negative when they shrank), nothing is
 * metered; a failed document fails the job; a missing job or one deleted
 * while its documents process (R8) changes no counter.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { engineProviders, stripeFake } from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";

import type { Jobs } from "./harness";
import type { Seeder } from "./world";
import {
  duringNextWait,
  loadJobs,
  partition,
  resetRuntime,
  runTask,
  sql,
  taskRuns,
  webhookEvents,
} from "./harness";
import {
  documentRow,
  expectedCounters,
  ingestJobRow,
  namespaceCounters,
  NS,
  ORG,
  organizationCounters,
  OTHER_NS,
  partitionResult,
  refusedPartitionError,
  seedWorld,
  statusOf,
  UNTOUCHED,
  untouchedCounters,
  vectorNamespace,
} from "./world";

const documentStates = () =>
  sql<{ id: string; status: string; totalPages: number; error: string | null }>(
    `SELECT id, status, "totalPages", error FROM document ORDER BY id`,
  );

const vectorRows = (namespace: string) =>
  (engineProviders.stores.get(namespace) ?? [])
    .map((row) => `${String(row.documentId)}:${row.text}`)
    .sort();

for (const region of ["us", "eu"] as const) {
  describe(`re-ingest (${region})`, () => {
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
        name: "Job one",
        status: "FAILED",
        error: "old error",
      });
      await ingestJobRow(seed, { id: "job2" });
      await ingestJobRow(seed, { id: "jobother", namespaceId: OTHER_NS });
      await documentRow(seed, { id: "a", ingestJobId: "job1", totalPages: 3 });
      await documentRow(seed, {
        id: "b",
        ingestJobId: "job1",
        status: "FAILED",
        error: "old error",
        completedAt: null,
        totalPages: 2.75,
      });
      await documentRow(seed, { id: "c", ingestJobId: "job2", totalPages: 1 });
      await documentRow(seed, {
        id: "d",
        ingestJobId: "jobother",
        namespaceId: OTHER_NS,
        totalPages: 1,
      });
      engineProviders.seedTurbopuffer(`as_${NS}`, [
        { id: "a_old", text: "old a", documentId: "a" },
        { id: "b_old", text: "old b", documentId: "b" },
        { id: "c_old", text: "old c", documentId: "c" },
      ]);
    });

    it("re-processes the job's documents and applies the page deltas", async () => {
      partition.results["/ingest"] = partitionResult({ totalPages: 2.5 });

      const run = await runTask(
        jobs.tasks.reIngest,
        { jobId: "job1" },
        { priority: 3600 },
      );

      expect(run.error).toBeUndefined();
      expect(run.output).toEqual({
        ingestJobId: "job1",
        documentsReprocessed: 2,
      });
      expect(await statusOf("ingest_job", "job1")).toEqual({
        status: "COMPLETED",
        error: null,
        preProcessingAt: true,
        processingAt: false,
        completedAt: true,
        failedAt: false,
      });
      expect(await documentStates()).toEqual([
        { id: "a", status: "COMPLETED", totalPages: 2.5, error: null },
        { id: "b", status: "COMPLETED", totalPages: 2.5, error: null },
        { id: "c", status: "COMPLETED", totalPages: 1, error: null },
        { id: "d", status: "COMPLETED", totalPages: 1, error: null },
      ]);

      // -0.5 (a) and -0.25 (b)
      const expected = expectedCounters({ totalPages: -0.75 });
      expect(await namespaceCounters(NS)).toEqual(expected.namespace);
      expect(await organizationCounters(ORG)).toEqual(expected.organization);
      expect(await untouchedCounters()).toEqual(UNTOUCHED);

      expect(vectorRows(vectorNamespace())).toEqual([
        "a:first chunk",
        "a:second chunk",
        "b:first chunk",
        "b:second chunk",
        "c:old c",
      ]);
      expect(stripeFake.calls).toEqual([]);

      const children = taskRuns()
        .filter((child) => child.taskId === "trigger-document-job")
        .sort((x, y) =>
          JSON.stringify(x.payload).localeCompare(JSON.stringify(y.payload)),
        );
      const payloads = children.map((child) => child.payload);
      if (region === "eu") {
        expect(payloads).toEqual(
          ["a", "b"].map((documentId) => ({
            documentId,
            ingestJobId: "job1",
            cleanup: true,
          })),
        );
      } else {
        expect(payloads).toMatchObject(
          ["a", "b"].map((documentId) => ({
            documentId,
            cleanup: true,
            ingestJob: { id: "job1" },
          })),
        );
      }
      expect(children.map((child) => child.options)).toEqual(
        ["a", "b"].map((documentId) => ({
          tags: [`doc_${documentId}`],
          priority: 3600,
          ...(region === "eu" && { region: "eu-central-1" }),
        })),
      );

      const events = await webhookEvents();
      expect(events.slice(0, 2)).toEqual([
        expect.objectContaining({
          event: "document.queued_for_resync",
          data: expect.objectContaining({
            status: "QUEUED_FOR_RESYNC",
            organizationId: `org_${ORG}`,
          }),
        }),
        expect.objectContaining({ event: "document.queued_for_resync" }),
      ]);
      expect(events.slice(2).map((event) => event.event)).toEqual([
        "document.processing",
        "document.ready",
        "document.processing",
        "document.ready",
      ]);
    });

    it("fails the job when a document fails", async () => {
      partition.status = 500;

      const run = await runTask(jobs.tasks.reIngest, { jobId: "job1" });

      expect(run.error).toBeUndefined();
      expect(await statusOf("ingest_job", "job1")).toMatchObject({
        status: "FAILED",
        error: "Failed to process documents",
        failedAt: true,
      });
      const error = refusedPartitionError(region, 500);
      expect(await documentStates()).toMatchObject([
        { id: "a", status: "FAILED", error },
        { id: "b", status: "FAILED", error },
        { id: "c", status: "COMPLETED" },
        { id: "d", status: "COMPLETED" },
      ]);
      expect(await namespaceCounters(NS)).toEqual(expectedCounters().namespace);
      expect(await organizationCounters(ORG)).toEqual(
        expectedCounters().organization,
      );
    });

    it("skips the failure hook of a missing job", async () => {
      const run = await runTask(jobs.tasks.reIngest, { jobId: "missing" });

      expect(run.ok).toBe(false);
      expect((run.error as Error).message).toBe("Ingest job not found");
      expect(run.hookError).toBeUndefined();
      expect(await statusOf("ingest_job", "job1")).toMatchObject({
        status: "FAILED",
        error: "old error",
      });
    });

    it("fails without changing the pages when the job is deleted while its documents process (R8)", async () => {
      partition.results["/ingest"] = partitionResult({ totalPages: 2.5 });
      duringNextWait(() => sql(`DELETE FROM ingest_job WHERE id = 'job1'`));

      const run = await runTask(jobs.tasks.reIngest, { jobId: "job1" });

      expect(run.ok).toBe(false);
      expect((run.error as Error).message).toBe("Ingest job not found");
      expect(run.hookError).toBeUndefined();
      expect(await namespaceCounters(NS)).toEqual(expectedCounters().namespace);
      expect(await organizationCounters(ORG)).toEqual(
        expectedCounters().organization,
      );
    });
  });
}
