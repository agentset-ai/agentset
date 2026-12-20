/**
 * The Drizzle tasks accept the payloads the Prisma-era code triggered (N-1,
 * test/fixtures/n1-payloads.ts): every shape parses, and the ones whose
 * content changed shape run.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { stripeFake } from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";

import type { Jobs } from "./harness";
import type { Seeder } from "./world";
import { n1Payloads, prismaInlineIngestJob } from "../fixtures/n1-payloads";
import { loadJobs, partition, resetRuntime, runTask } from "./harness";
import {
  documentRow,
  ingestJobRow,
  NAMESPACE_CONFIG,
  NS,
  ORG,
  partitionResult,
  seedWorld,
  statusOf,
  STRIPE_CUSTOMER,
  WEBHOOK,
} from "./world";

const inlineIngestJob = prismaInlineIngestJob({
  jobId: "job1",
  namespaceId: NS,
  organizationId: ORG,
  stripeId: STRIPE_CUSTOMER,
  namespaceConfig: NAMESPACE_CONFIG,
});

const PAYLOADS = n1Payloads({
  jobId: "job1",
  documentId: "doc1",
  namespaceId: NS,
  organizationId: ORG,
  webhookId: WEBHOOK,
  inlineIngestJob,
});

for (const region of ["us", "eu"] as const) {
  describe(`N-1 payloads (${region})`, () => {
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

    const cases = () =>
      Object.entries({
        ...PAYLOADS,
        processDocument: PAYLOADS.processDocument[region],
        sendWebhook: PAYLOADS.sendWebhook[region],
      }) as [keyof Jobs["tasks"], unknown[]][];

    it("parses every payload", () => {
      for (const [task, payloads] of cases()) {
        for (const payload of payloads) {
          expect(
            () => jobs.tasks[task].schema.parse(structuredClone(payload)),
            `${task}: ${JSON.stringify(payload)}`,
          ).not.toThrow();
        }
      }
    });

    it("processes a document of a Prisma-era inline payload", async () => {
      await ingestJobRow(seed, { id: "job1", status: "PROCESSING" });
      await documentRow(seed, {
        id: "doc1",
        ingestJobId: "job1",
        status: "QUEUED",
        completedAt: null,
      });
      partition.results["/ingest"] = partitionResult({ totalPages: 2 });

      const run = await runTask(
        jobs.tasks.processDocument,
        PAYLOADS.processDocument[region][0],
      );

      expect(run.error).toBeUndefined();
      expect(run.output).toMatchObject({ meterSuccess: true, pagesDelta: 2 });
      expect(await statusOf("document", "doc1")).toMatchObject({
        status: "COMPLETED",
      });
      expect(stripeFake.calls).toHaveLength(1);
    });

    it("runs every delete payload", async () => {
      // the rows are gone: each delete reports it and succeeds
      for (const task of [
        "deleteDocument",
        "deleteIngestJob",
        "deleteNamespace",
        "deleteOrganization",
      ] as const) {
        for (const payload of PAYLOADS[task]) {
          const run = await runTask(jobs.tasks[task], {
            ...payload,
            ...("documentId" in payload && { documentId: "missing" }),
            ...("jobId" in payload && { jobId: "missing" }),
            ...("namespaceId" in payload && { namespaceId: "missing" }),
            ...("organizationId" in payload && { organizationId: "missing" }),
          });

          expect(
            run.error,
            `${task}: ${JSON.stringify(payload)}`,
          ).toBeUndefined();
          expect(run.output).toMatchObject({ deleted: false });
        }
      }
    });
  });
}
