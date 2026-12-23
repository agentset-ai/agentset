/**
 * EU text sources (moved here from the Prisma-mocked unit test in L4-05):
 * the text goes to the partition API as an uploaded file, deleted once
 * partitioning ends, however it ends, and with the document. US sends the
 * text inline and stores nothing.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { PARTITION_BODY_TOO_LARGE_MESSAGE } from "@agentset/engine/errors";
import { s3Fake } from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";

import type { Jobs } from "./harness";
import type { Seeder } from "./world";
import {
  harnessS3Bucket,
  loadJobs,
  partition,
  resetRuntime,
  runTask,
  sql,
} from "./harness";
import {
  documentRow,
  ingestJobRow,
  INLINE_INGEST_JOB,
  seedWorld,
} from "./world";

const SOURCES = {
  text: { type: "TEXT", text: "Some private text" },
  file: { type: "MANAGED_FILE", key: "uploads/file.pdf" },
};

const SOURCE_KEY = "documents/doc1/source.txt";

/** The S3 operations on the document's text source. */
const sourceOps = () =>
  s3Fake.writes
    .filter((write) => write.key === SOURCE_KEY)
    .map((write) => write.op);

/** [label, failure, the run's error on EU] */
const failures: [string, () => unknown, unknown][] = [
  [
    "the partition request is rejected",
    () => {
      partition.status = 503;
    },
    "Task failed (status=503, documentId=doc1)",
  ],
  [
    "the request body is too large",
    // EU refuses bodies of 1.9 MiB or more; US sends them
    () =>
      sql(`UPDATE document SET config = $1 WHERE id = 'doc1'`, [
        JSON.stringify({ metadata: { blob: "x".repeat(2 * 1024 * 1024) } }),
      ]),
    PARTITION_BODY_TOO_LARGE_MESSAGE,
  ],
  [
    "the partition result never arrives",
    () => {
      delete partition.results["/ingest"];
    },
    // "Timed out", sanitized
    expect.stringMatching(/^Task failed/),
  ],
];

for (const region of ["us", "eu"] as const) {
  describe(`text sources (${region})`, () => {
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
      // a failed partition by default
      partition.results["/ingest"] = () => ({ status: 500 });
    });

    const seedDocument = (source: (typeof SOURCES)[keyof typeof SOURCES]) =>
      documentRow(seed, {
        id: "doc1",
        ingestJobId: "job1",
        status: "QUEUED",
        completedAt: null,
        source,
      });

    const processDocument = () =>
      runTask(jobs.tasks.processDocument, {
        documentId: "doc1",
        ingestJob: INLINE_INGEST_JOB,
      });

    describe("when processing", () => {
      it("deletes the text source once partitioning finishes (EU only)", async () => {
        await seedDocument(SOURCES.text);

        const run = await processDocument();

        expect((run.error as Error).message).toBe("Partition Error");
        expect(sourceOps()).toEqual(region === "eu" ? ["put", "delete"] : []);
        expect(s3Fake.has(harnessS3Bucket(), SOURCE_KEY)).toBe(false);
      });

      it("still reports the partition result when the cleanup fails", async () => {
        await seedDocument(SOURCES.text);
        s3Fake.fail = (request) =>
          request.startsWith("DeleteObjectCommand ") &&
          request.endsWith(SOURCE_KEY)
            ? new Error("storage unavailable")
            : undefined;

        const run = await processDocument();

        expect((run.error as Error).message).toBe("Partition Error");
        expect(sourceOps()).toEqual(region === "eu" ? ["put"] : []);
      });

      it("leaves other sources alone", async () => {
        await seedDocument(SOURCES.file);

        const run = await processDocument();

        expect((run.error as Error).message).toBe("Partition Error");
        expect(sourceOps()).toEqual([]);
        expect(s3Fake.writes).toEqual([]);
      });

      it.each(failures)(
        "deletes the text source when %s (EU only)",
        async (_label, fail, euError) => {
          await seedDocument(SOURCES.text);
          await fail();

          const run = await processDocument();

          expect(run.ok).toBe(false);
          if (region === "eu") {
            expect((run.error as Error).message).toEqual(euError);
          }
          expect(sourceOps()).toEqual(region === "eu" ? ["put", "delete"] : []);
        },
      );
    });

    describe("when deleting", () => {
      const deleteDocument = () =>
        runTask(jobs.tasks.deleteDocument, {
          documentId: "doc1",
          skipWebhooks: true,
        });

      it("deletes the text source with the document (EU only)", async () => {
        await seedDocument(SOURCES.text);

        const run = await deleteDocument();

        expect(run.output).toMatchObject({ deleted: true });
        expect(sourceOps()).toEqual(region === "eu" ? ["delete"] : []);
      });

      it("deletes managed files", async () => {
        await seedDocument(SOURCES.file);

        const run = await deleteDocument();

        expect(run.output).toMatchObject({ deleted: true });
        expect(
          s3Fake.writes
            .filter((write) => write.key === SOURCES.file.key)
            .map((write) => write.op),
        ).toEqual(["delete"]);
        expect(sourceOps()).toEqual([]);
      });
    });
  });
}
