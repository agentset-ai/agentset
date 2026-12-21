/**
 * delete-document, delete-ingest-job, delete-namespace and delete-org on the
 * harness (L4-05). Port checklist: every delete is tenant-scoped (only the
 * target's rows and counters change; the other organization, the sibling
 * namespace and other ingest jobs keep theirs), the counter transactions are
 * atomic, and a row that disappears mid-run fails the run like Prisma's
 * P2025 did (R8), without touching the counters.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { engineProviders, s3Fake } from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";
import { redisCommand } from "@agentset/test-utils/redis";

import type { Jobs } from "./harness";
import type { Seeder } from "./world";
import {
  duringNextWait,
  harnessS3Bucket,
  loadJobs,
  resetRuntime,
  runTask,
  sql,
  taskRuns,
  waitCount,
  webhookEvents,
} from "./harness";
import {
  chunksKey,
  documentRow,
  expectedCounters,
  ingestJobRow,
  namespaceCounters,
  NS,
  NS2,
  ORG,
  organizationCounters,
  OTHER_NS,
  OTHER_ORG,
  OTHER_WEBHOOK,
  seedWorld,
  UNTOUCHED,
  untouchedCounters,
  WEBHOOK,
} from "./world";

const IMAGES_BUCKET = "agentset-test-images";
const ASSETS_BUCKET = "agentset-test-assets";
const ASSETS_URL = "https://assets.agentset.invalid";

/** Payloads of the child runs of a task, in id order (the task's query has no order). */
const childPayloads = (taskId: string) =>
  taskRuns()
    .filter((run) => run.taskId === taskId)
    .map((run) => run.payload)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

const ids = async (table: string, where = "TRUE", values: unknown[] = []) =>
  (
    await sql<{ id: string }>(
      `SELECT id FROM "${table}" WHERE ${where} ORDER BY id`,
      values,
    )
  ).map((row) => row.id);

/** Vector rows per document id in the namespace's Turbopuffer store. */
const vectorDocuments = (namespaceId: string) =>
  (engineProviders.stores.get(`turbopuffer:as_${namespaceId}`) ?? [])
    .map((row) => String(row.documentId))
    .sort();

const seedVectors = (namespaceId: string, documentIds: string[]) =>
  engineProviders.seedTurbopuffer(
    `as_${namespaceId}`,
    documentIds.map((documentId) => ({
      id: `${documentId}_chunk`,
      text: `chunk of ${documentId}`,
      documentId,
    })),
  );

/**
 * Runs `test` with a BEFORE UPDATE trigger on `table` whose plpgsql `body`
 * runs for every updated row (others' writes during a run).
 */
const withUpdateTrigger = async (
  table: string,
  body: string,
  test: () => Promise<void>,
) => {
  await sql(`CREATE FUNCTION jobs_test_trigger() RETURNS trigger AS $$
    BEGIN ${body} RETURN NEW; END $$ LANGUAGE plpgsql`);
  await sql(`CREATE TRIGGER jobs_test_trigger BEFORE UPDATE ON "${table}"
    FOR EACH ROW EXECUTE FUNCTION jobs_test_trigger()`);
  try {
    await test();
  } finally {
    await sql(`DROP TRIGGER jobs_test_trigger ON "${table}"`);
    await sql(`DROP FUNCTION jobs_test_trigger()`);
  }
};

for (const region of ["us", "eu"] as const) {
  describe(`delete tasks (${region})`, () => {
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

    describe("delete-document", () => {
      beforeEach(async () => {
        await ingestJobRow(seed, { id: "job1" });
        await ingestJobRow(seed, { id: "jobother", namespaceId: OTHER_NS });
        await documentRow(seed, {
          id: "doc1",
          ingestJobId: "job1",
          name: "one.txt",
          totalPages: 2,
          totalCharacters: 2000,
          totalChunks: 4,
        });
        await documentRow(seed, {
          id: "docfailed",
          ingestJobId: "job1",
          status: "FAILED",
          error: "Pages limit exceeded",
          completedAt: null,
          totalPages: 4,
        });
        await documentRow(seed, {
          id: "docother",
          ingestJobId: "jobother",
          namespaceId: OTHER_NS,
          totalPages: 7,
        });
        s3Fake.put(harnessS3Bucket(), chunksKey(NS, "doc1"), "{}");
        s3Fake.put(harnessS3Bucket(), chunksKey(OTHER_NS, "docother"), "{}");
        s3Fake.put(IMAGES_BUCKET, `namespaces/${NS}/documents/doc1/p1.png`);
        seedVectors(NS, ["doc1", "docfailed"]);
        seedVectors(OTHER_NS, ["docother"]);
      });

      it("deletes the document, its files and vectors; moves its pages to deletedPages", async () => {
        const run = await runTask(jobs.tasks.deleteDocument, {
          documentId: "doc1",
          updateCounters: true,
        });

        expect(run.error).toBeUndefined();
        expect(run.output).toMatchObject({
          documentId: "doc1",
          deleted: true,
          pagesDeleted: 2,
        });
        expect(await ids("document")).toEqual(["docfailed", "docother"]);
        expect(vectorDocuments(NS)).toEqual(["docfailed"]);
        expect(vectorDocuments(OTHER_NS)).toEqual(["docother"]);
        expect(s3Fake.has(harnessS3Bucket(), chunksKey(NS, "doc1"))).toBe(
          false,
        );
        expect(
          s3Fake.has(harnessS3Bucket(), chunksKey(OTHER_NS, "docother")),
        ).toBe(true);
        expect(
          s3Fake.has(IMAGES_BUCKET, `namespaces/${NS}/documents/doc1/p1.png`),
        ).toBe(false);

        const expected = expectedCounters({
          totalDocuments: -1,
          totalPages: -2,
          deletedPages: 2,
        });
        expect(await namespaceCounters(NS)).toEqual(expected.namespace);
        // the organization keeps the pages in totalPages until the cycle ends
        expect(await organizationCounters(ORG)).toEqual({
          ...expected.organization,
          totalPages: expectedCounters().organization.totalPages,
        });
        expect(await untouchedCounters()).toEqual(UNTOUCHED);

        const events = await webhookEvents();
        expect(events).toEqual([
          {
            webhookId: WEBHOOK,
            event: "document.deleted",
            data: expect.objectContaining({
              id: "doc_doc1",
              namespaceId: `ns_${NS}`,
              organizationId: `org_${ORG}`,
              status: "DELETING",
              totalPages: 2,
            }),
          },
        ]);
      });

      it("counts no pages for a document that never completed", async () => {
        const run = await runTask(jobs.tasks.deleteDocument, {
          documentId: "docfailed",
          updateCounters: true,
        });

        expect(run.output).toMatchObject({ deleted: true, pagesDeleted: 0 });
        const expected = expectedCounters({ totalDocuments: -1 });
        expect(await namespaceCounters(NS)).toEqual(expected.namespace);
        expect(await organizationCounters(ORG)).toEqual(expected.organization);
      });

      it("re-reads the pages inside the transaction", async () => {
        // the pages change after the first read
        await withUpdateTrigger(
          "document",
          `IF NEW.status = 'DELETING' THEN NEW."totalPages" := 6; END IF;`,
          async () => {
            const run = await runTask(jobs.tasks.deleteDocument, {
              documentId: "doc1",
              updateCounters: true,
            });

            expect(run.output).toMatchObject({ pagesDeleted: 6 });
          },
        );
        expect(await namespaceCounters(NS)).toEqual(
          expectedCounters({ totalDocuments: -1, totalPages: -6 }).namespace,
        );
      });

      it("leaves the counters to the parent without updateCounters", async () => {
        const run = await runTask(jobs.tasks.deleteDocument, {
          documentId: "doc1",
          skipWebhooks: true,
        });

        expect(run.output).toMatchObject({ deleted: true, pagesDeleted: 2 });
        expect(await ids("document")).toEqual(["docfailed", "docother"]);
        expect(await namespaceCounters(NS)).toEqual(
          expectedCounters().namespace,
        );
        expect(await organizationCounters(ORG)).toEqual(
          expectedCounters().organization,
        );
        expect(await webhookEvents()).toEqual([]);
      });

      it("reports a missing document without failing", async () => {
        const run = await runTask(jobs.tasks.deleteDocument, {
          documentId: "missing",
          updateCounters: true,
        });

        expect(run.output).toEqual({
          documentId: "missing",
          deleted: false,
          reason: "Document not found",
        });
        expect(await ids("document")).toHaveLength(3);
      });

      it("rolls the delete back when a counter update fails", async () => {
        await withUpdateTrigger(
          "organization",
          `RAISE EXCEPTION 'organization update failed';`,
          async () => {
            const run = await runTask(jobs.tasks.deleteDocument, {
              documentId: "doc1",
              updateCounters: true,
            });

            expect(run.ok).toBe(false);
          },
        );
        expect(await ids("document")).toEqual([
          "doc1",
          "docfailed",
          "docother",
        ]);
        expect(await namespaceCounters(NS)).toEqual(
          expectedCounters().namespace,
        );
        expect(await organizationCounters(ORG)).toEqual(
          expectedCounters().organization,
        );
      });
    });

    describe("delete-ingest-job", () => {
      beforeEach(async () => {
        await ingestJobRow(seed, { id: "job1", name: "Job one" });
        await ingestJobRow(seed, { id: "job2" });
        await ingestJobRow(seed, { id: "jobother", namespaceId: OTHER_NS });
        await documentRow(seed, {
          id: "a",
          ingestJobId: "job1",
          totalPages: 2,
        });
        await documentRow(seed, {
          id: "b",
          ingestJobId: "job1",
          totalPages: 3,
        });
        await documentRow(seed, {
          id: "c",
          ingestJobId: "job1",
          status: "FAILED",
          completedAt: null,
          totalPages: 4,
        });
        await documentRow(seed, {
          id: "d",
          ingestJobId: "job2",
          totalPages: 1,
        });
        await documentRow(seed, {
          id: "e",
          ingestJobId: "jobother",
          namespaceId: OTHER_NS,
        });
        seedVectors(NS, ["a", "b", "c", "d"]);
      });

      it("deletes the job's documents through delete-document and updates the counters once", async () => {
        const run = await runTask(jobs.tasks.deleteIngestJob, {
          jobId: "job1",
        });

        expect(run.error).toBeUndefined();
        expect(run.output).toEqual({ jobId: "job1", deleted: true });
        expect(await ids("ingest_job")).toEqual(["job2", "jobother"]);
        expect(await ids("document")).toEqual(["d", "e"]);
        expect(vectorDocuments(NS)).toEqual(["d"]);

        const children = taskRuns().filter(
          (child) => child.taskId === "delete-document-job",
        );
        expect(childPayloads("delete-document-job")).toEqual([
          { documentId: "a" },
          { documentId: "b" },
          { documentId: "c" },
        ]);
        expect(children.every((child) => child.ok)).toBe(true);
        if (region === "eu") {
          expect(children[0]!.options).toMatchObject({
            region: "eu-central-1",
          });
        }

        // 3 documents, 5 completed pages
        const expected = expectedCounters({
          totalIngestJobs: -1,
          totalDocuments: -3,
          totalPages: -5,
          deletedPages: 5,
        });
        expect(await namespaceCounters(NS)).toEqual(expected.namespace);
        expect(await organizationCounters(ORG)).toEqual({
          ...expected.organization,
          totalPages: expectedCounters().organization.totalPages,
        });
        expect(await untouchedCounters()).toEqual(UNTOUCHED);

        const events = await webhookEvents();
        expect(events.map((event) => event.event)).toEqual([
          "document.deleted",
          "document.deleted",
          "document.deleted",
          "ingest_job.deleted",
        ]);
        expect(events.at(-1)!.data).toMatchObject({
          id: "job_job1",
          name: "Job one",
          namespaceId: `ns_${NS}`,
          organizationId: `org_${ORG}`,
          status: "DELETING",
        });
      });

      it("passes skipWebhooks to the documents", async () => {
        await runTask(jobs.tasks.deleteIngestJob, {
          jobId: "job1",
          skipWebhooks: true,
        });

        expect(await webhookEvents()).toEqual([]);
        expect(childPayloads("delete-document-job")).toEqual([
          { documentId: "a", skipWebhooks: true },
          { documentId: "b", skipWebhooks: true },
          { documentId: "c", skipWebhooks: true },
        ]);
      });

      it("updates the counters of the job's own organization", async () => {
        await runTask(jobs.tasks.deleteIngestJob, { jobId: "jobother" });

        expect(await ids("ingest_job")).toEqual(["job1", "job2"]);
        expect(await ids("document")).toEqual(["a", "b", "c", "d"]);
        expect(await organizationCounters(OTHER_ORG)).toEqual(
          expectedCounters({ totalIngestJobs: -1, totalDocuments: -1 })
            .organization,
        );
        expect(await organizationCounters(ORG)).toEqual(
          expectedCounters().organization,
        );
      });

      it("reports a missing job without failing", async () => {
        const run = await runTask(jobs.tasks.deleteIngestJob, {
          jobId: "missing",
        });

        expect(run.output).toEqual({
          jobId: "missing",
          deleted: false,
          reason: "Ingest job not found",
        });
      });

      it("fails without changing the counters when the job is gone after its documents (R8)", async () => {
        duringNextWait(() => sql(`DELETE FROM ingest_job WHERE id = 'job1'`));

        const run = await runTask(jobs.tasks.deleteIngestJob, {
          jobId: "job1",
        });

        expect(run.ok).toBe(false);
        expect(run.error).toMatchObject({ message: "Ingest job not found" });
        expect(await namespaceCounters(NS)).toEqual(
          expectedCounters().namespace,
        );
        expect(await organizationCounters(ORG)).toEqual(
          expectedCounters().organization,
        );
      });
    });

    describe("delete-namespace", () => {
      beforeEach(async () => {
        await seed.hosting({
          id: "host1",
          namespaceId: NS,
          logo: `${ASSETS_URL}/hosting/logo.png`,
          ogImage: `${ASSETS_URL}/hosting/og.png`,
        });
        s3Fake.put(ASSETS_BUCKET, "hosting/logo.png");
        s3Fake.put(ASSETS_BUCKET, "hosting/og.png");
        await seed.namespaceWebhook({ namespaceId: NS, webhookId: WEBHOOK });
        await seed.namespaceWebhook({ namespaceId: NS2, webhookId: WEBHOOK });
        await seed.namespaceWebhook({
          namespaceId: OTHER_NS,
          webhookId: OTHER_WEBHOOK,
        });
        await ingestJobRow(seed, { id: "job1" });
        await ingestJobRow(seed, { id: "job2" });
        await ingestJobRow(seed, { id: "jobsibling", namespaceId: NS2 });
        await ingestJobRow(seed, { id: "jobother", namespaceId: OTHER_NS });
        await documentRow(seed, {
          id: "a",
          ingestJobId: "job1",
          totalPages: 2,
        });
        await documentRow(seed, {
          id: "b",
          ingestJobId: "job2",
          totalPages: 3,
        });
        await documentRow(seed, {
          id: "s",
          ingestJobId: "jobsibling",
          namespaceId: NS2,
        });
        await documentRow(seed, {
          id: "o",
          ingestJobId: "jobother",
          namespaceId: OTHER_NS,
        });
      });

      it("deletes the namespace, its jobs, documents, hosting assets and webhook links only", async () => {
        const run = await runTask(jobs.tasks.deleteNamespace, {
          namespaceId: NS,
        });

        expect(run.error).toBeUndefined();
        expect(run.output).toEqual({ namespaceId: NS, deleted: true });
        expect(await ids("namespace")).toEqual([NS2, OTHER_NS].sort());
        expect(await ids("ingest_job")).toEqual(["jobother", "jobsibling"]);
        expect(await ids("document")).toEqual(["o", "s"]);
        expect(await ids("Hosting")).toEqual([]);
        expect(
          await sql(
            `SELECT "namespaceId", "webhookId" FROM "NamespaceWebhook" ORDER BY "namespaceId"`,
          ),
        ).toEqual([
          { namespaceId: NS2, webhookId: WEBHOOK },
          { namespaceId: OTHER_NS, webhookId: OTHER_WEBHOOK },
        ]);
        expect(await ids("Webhook")).toEqual([OTHER_WEBHOOK, WEBHOOK].sort());
        expect(s3Fake.has(ASSETS_BUCKET, "hosting/logo.png")).toBe(false);
        expect(s3Fake.has(ASSETS_BUCKET, "hosting/og.png")).toBe(false);

        // the child tasks moved the documents and jobs out of the counters
        expect(await organizationCounters(ORG)).toEqual({
          ...expectedCounters({
            totalNamespaces: -1,
            totalIngestJobs: -2,
            totalDocuments: -2,
            deletedPages: 5,
          }).organization,
        });
        expect(await untouchedCounters()).toEqual(UNTOUCHED);
        expect(await webhookEvents()).toEqual([]);
        expect(childPayloads("delete-ingest-job")).toEqual([
          { jobId: "job1", skipWebhooks: true },
          { jobId: "job2", skipWebhooks: true },
        ]);
      });

      it("reports a missing namespace without failing", async () => {
        const run = await runTask(jobs.tasks.deleteNamespace, {
          namespaceId: "missing",
        });

        expect(run.output).toEqual({
          namespaceId: "missing",
          deleted: false,
          reason: "Namespace not found",
        });
        expect(await ids("NamespaceWebhook")).toHaveLength(3);
      });

      it("fails without changing the organization when the namespace is gone after its jobs (R8)", async () => {
        duringNextWait(() => sql(`DELETE FROM namespace WHERE id = '${NS}'`));

        const run = await runTask(jobs.tasks.deleteNamespace, {
          namespaceId: NS,
        });

        expect(run.ok).toBe(false);
        expect(run.error).toMatchObject({ message: "Namespace not found" });
        expect((await organizationCounters(ORG))!.totalNamespaces).toBe(
          expectedCounters().organization.totalNamespaces,
        );
      });
    });

    describe("delete-org", () => {
      beforeEach(async () => {
        for (const [n, organizationId] of [
          [1, ORG],
          [2, OTHER_ORG],
        ] as const) {
          await seed.user({ id: `user${n}`, email: `user${n}@example.test` });
          await seed.member({ organizationId, userId: `user${n}` });
          await seed.organizationApiKey({ organizationId });
          await seed.invitation({ organizationId, inviterId: `user${n}` });
        }
        await seed.namespaceWebhook({ namespaceId: NS, webhookId: WEBHOOK });
        await seed.namespaceWebhook({
          namespaceId: OTHER_NS,
          webhookId: OTHER_WEBHOOK,
        });
        await ingestJobRow(seed, { id: "job1" });
        await ingestJobRow(seed, { id: "jobsibling", namespaceId: NS2 });
        await ingestJobRow(seed, { id: "jobother", namespaceId: OTHER_NS });
        await documentRow(seed, { id: "a", ingestJobId: "job1" });
        await documentRow(seed, {
          id: "s",
          ingestJobId: "jobsibling",
          namespaceId: NS2,
        });
        await documentRow(seed, {
          id: "o",
          ingestJobId: "jobother",
          namespaceId: OTHER_NS,
        });
        await redisCommand(["SET", `webhook:org:${ORG}`, "[]"]);
        await redisCommand(["SET", `webhook:org:${OTHER_ORG}`, "[]"]);
      });

      const rowsOf = async (organizationId: string) => ({
        organization: await ids("organization", "id = $1", [organizationId]),
        members: await ids("member", `"organizationId" = $1`, [organizationId]),
        invitations: await ids("invitation", `"organizationId" = $1`, [
          organizationId,
        ]),
        apiKeys: await ids("OrganizationApiKey", `"organizationId" = $1`, [
          organizationId,
        ]),
        webhooks: await ids("Webhook", `"organizationId" = $1`, [
          organizationId,
        ]),
        namespaces: await ids("namespace", `"organizationId" = $1`, [
          organizationId,
        ]),
        ingestJobs: await ids(
          "ingest_job",
          `"namespaceId" IN (SELECT id FROM namespace WHERE "organizationId" = $1)`,
          [organizationId],
        ),
        documents: await ids(
          "document",
          `"namespaceId" IN (SELECT id FROM namespace WHERE "organizationId" = $1)`,
          [organizationId],
        ),
      });

      it("deletes the organization and everything in it, nothing of another", async () => {
        const otherBefore = await rowsOf(OTHER_ORG);

        const run = await runTask(jobs.tasks.deleteOrganization, {
          organizationId: ORG,
        });

        expect(run.error).toBeUndefined();
        expect(run.output).toEqual({ organizationId: ORG, deleted: true });
        expect(await rowsOf(ORG)).toEqual({
          organization: [],
          members: [],
          invitations: [],
          apiKeys: [],
          webhooks: [],
          namespaces: [],
          ingestJobs: [],
          documents: [],
        });
        expect(await rowsOf(OTHER_ORG)).toEqual(otherBefore);
        expect(otherBefore.documents).toEqual(["o"]);
        expect(await ids("NamespaceWebhook")).toHaveLength(1);
        expect(await organizationCounters(OTHER_ORG)).toEqual(
          UNTOUCHED.otherOrganization,
        );
        expect(await namespaceCounters(OTHER_NS)).toEqual(
          UNTOUCHED.otherNamespace,
        );
        // the org's webhook cache is gone, another org's stays
        expect(await redisCommand(["EXISTS", `webhook:org:${ORG}`])).toBe(0);
        expect(await redisCommand(["EXISTS", `webhook:org:${OTHER_ORG}`])).toBe(
          1,
        );
        expect(await webhookEvents()).toEqual([]);
        expect(childPayloads("delete-namespace-job")).toEqual([
          { namespaceId: NS },
          { namespaceId: NS2 },
        ]);
        expect(waitCount()).toBeGreaterThan(0);
      });

      it("reports a missing organization without failing", async () => {
        const run = await runTask(jobs.tasks.deleteOrganization, {
          organizationId: "missing",
        });

        expect(run.output).toEqual({
          organizationId: "missing",
          deleted: false,
          reason: "Organization not found",
        });
        expect(await ids("Webhook")).toHaveLength(2);
      });

      it("fails when the organization is gone after its namespaces (R8)", async () => {
        duringNextWait(() =>
          sql(`DELETE FROM organization WHERE id = '${ORG}'`),
        );

        const run = await runTask(jobs.tasks.deleteOrganization, {
          organizationId: ORG,
        });

        expect(run.ok).toBe(false);
        expect(run.error).toMatchObject({
          message: "Organization not found",
        });
        expect(await rowsOf(OTHER_ORG)).toMatchObject({
          organization: [OTHER_ORG],
        });
      });
    });
  });
}
