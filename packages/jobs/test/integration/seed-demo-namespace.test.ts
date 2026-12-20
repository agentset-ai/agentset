/**
 * seed-demo-namespace on the harness (L4-05): the template's documents with
 * their precomputed chunks (fetched from the assets host) become an ingest
 * job, documents, vectors and chunk files of an active namespace of the
 * organization, counted in one transaction. EU has no demo templates.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getDemoTemplate } from "@agentset/demo";
import {
  engineProviders,
  fetchFake,
  json,
  s3Fake,
} from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";

import type { Jobs } from "./harness";
import {
  harnessS3Bucket,
  loadJobs,
  resetRuntime,
  runTask,
  sql,
} from "./harness";
import {
  chunksKey,
  expectedCounters,
  namespaceCounters,
  NS,
  ORG,
  organizationCounters,
  OTHER_NS,
  seedWorld,
  UNTOUCHED,
  untouchedCounters,
  vectorNamespace,
} from "./world";

const TEMPLATE_ID = "academic-research";
const PAYLOAD = {
  namespaceId: NS,
  organizationId: ORG,
  templateId: TEMPLATE_ID,
};

/** The precomputed chunks file of a demo document. */
const chunksFile = (name: string, pages?: number) => ({
  metadata: {
    filename: `${name}.pdf`,
    namespaceId: "{NAMESPACE_ID}",
    documentId: "{DOCUMENT_ID}",
  },
  total_characters: 3000,
  total_chunks: 2,
  document_properties: { fileSize: 999, mimeType: "application/pdf" },
  total_tokens: 42,
  ...(pages !== undefined && { total_pages: pages }),
  chunks: [0, 1].map((index) => ({
    id: `${name}_${index}`,
    text: `${name} chunk ${index}`,
    metadata: { sequence_number: index },
    embedding: [1, 0, 0, 0, 0, 0, 0, index],
  })),
});

/** Path on the assets host → response. */
let assets: Record<string, () => Response> = {};

const jobRows = () =>
  sql<{
    id: string;
    name: string;
    status: string;
    error: string | null;
    payload: unknown;
  }>(
    `SELECT id, name, status, error, payload FROM ingest_job
      WHERE "namespaceId" = $1`,
    [NS],
  );

const documentRows = () =>
  sql<{
    id: string;
    name: string;
    status: string;
    ingestJobId: string;
    source: unknown;
    totalTokens: number;
    totalPages: number;
    totalChunks: number;
    documentProperties: unknown;
  }>(
    `SELECT id, name, status, "ingestJobId", source, "totalTokens",
            "totalPages", "totalChunks", "documentProperties"
       FROM document ORDER BY name`,
  );

for (const region of ["us", "eu"] as const) {
  describe(`seed-demo-namespace (${region})`, () => {
    let jobs: Jobs;

    beforeAll(async () => {
      jobs = await loadJobs(region);
      fetchFake.register({
        host: "assets.agentset.ai",
        handle: (request) => {
          const respond = assets[new URL(request.url).pathname];
          return respond
            ? respond()
            : new Response("not found", { status: 404 });
        },
      });
    });
    afterAll(() => {
      fetchFake.handlers.delete("assets.agentset.ai");
      jobs.dispose();
    });

    beforeEach(async () => {
      await truncateAll();
      await resetRuntime();
      await seedWorld();
      assets = {
        "/demos/academic-papers/1706.03762v7-chunks.json": () =>
          json(chunksFile("attention", 7)),
        "/demos/academic-papers/1810.04805v2-chunks.json": () =>
          json(chunksFile("bert")),
      };
    });

    if (region === "eu") {
      it("refuses to seed", async () => {
        const run = await runTask(jobs.tasks.seedDemoNamespace, PAYLOAD);

        expect((run.error as Error).message).toBe(
          "Demo templates are not available in this region",
        );
        expect(await jobRows()).toEqual([]);
      });
      return;
    }

    it("seeds the template's documents, vectors and chunk files", async () => {
      const template = getDemoTemplate(TEMPLATE_ID)!;

      const run = await runTask(jobs.tasks.seedDemoNamespace, PAYLOAD);

      expect(run.error).toBeUndefined();
      const [job, ...otherJobs] = await jobRows();
      expect(otherJobs).toEqual([]);
      expect(job).toEqual({
        id: expect.any(String),
        name: template.name,
        status: "COMPLETED",
        error: null,
        payload: template.ingestJob,
      });
      expect(run.output).toEqual({
        ...PAYLOAD,
        ingestJobId: job!.id,
        totalDocuments: 2,
        // 7 + 3000 characters / 1000
        totalPages: 10,
      });

      const documents = await documentRows();
      expect(documents).toEqual(
        template.ingestJob.items
          .map((item, index) => ({
            id: expect.any(String),
            name: item.fileName,
            status: "COMPLETED",
            ingestJobId: job!.id,
            source: { type: "FILE", fileUrl: item.fileUrl },
            totalTokens: 42,
            totalPages: index === 0 ? 7 : 3,
            totalChunks: 2,
            documentProperties: { fileSize: 999, mimeType: "application/pdf" },
          }))
          .sort((x, y) => x.name.localeCompare(y.name)),
      );

      const expected = expectedCounters({
        totalIngestJobs: 1,
        totalDocuments: 2,
        totalPages: 10,
      });
      expect(await namespaceCounters(NS)).toEqual(expected.namespace);
      expect(await organizationCounters(ORG)).toEqual(expected.organization);
      expect(await untouchedCounters()).toEqual(UNTOUCHED);

      const [attention] = documents.filter((document) =>
        document.name.startsWith("attention"),
      );
      expect(
        (engineProviders.stores.get(vectorNamespace()) ?? [])
          .filter((row) => row.documentId === attention!.id)
          .map((row) => ({ text: row.text, namespaceId: row.namespaceId })),
      ).toEqual([
        { text: "attention chunk 0", namespaceId: NS },
        { text: "attention chunk 1", namespaceId: NS },
      ]);

      const stored = s3Fake.objects.get(
        `${harnessS3Bucket()}/${chunksKey(NS, attention!.id)}`,
      );
      const file = JSON.parse(new TextDecoder().decode(stored!.body)) as {
        metadata: Record<string, string>;
        chunks: Record<string, unknown>[];
      };
      expect(file.metadata).toMatchObject({
        namespaceId: NS,
        documentId: attention!.id,
      });
      expect(file.chunks[0]).not.toHaveProperty("embedding");
    });

    const expectRefused = async (payload: typeof PAYLOAD) => {
      const run = await runTask(jobs.tasks.seedDemoNamespace, payload);

      expect((run.error as Error).message).toBe("Namespace not found");
      expect(await sql(`SELECT id FROM ingest_job`)).toEqual([]);
      expect(await namespaceCounters(NS)).toEqual(expectedCounters().namespace);
      expect(await untouchedCounters()).toEqual(UNTOUCHED);
    };

    it("refuses a namespace of another organization", () =>
      expectRefused({ ...PAYLOAD, namespaceId: OTHER_NS }));

    it("refuses a namespace that is not active", async () => {
      await sql(`UPDATE namespace SET status = 'DELETING' WHERE id = $1`, [NS]);

      await expectRefused(PAYLOAD);
    });

    it("refuses an unknown template", async () => {
      const run = await runTask(jobs.tasks.seedDemoNamespace, {
        ...PAYLOAD,
        templateId: "missing",
      });

      expect((run.error as Error).message).toBe("Template not found");
    });

    it("fails the job when a chunks file cannot be fetched", async () => {
      delete assets["/demos/academic-papers/1810.04805v2-chunks.json"];

      const run = await runTask(jobs.tasks.seedDemoNamespace, PAYLOAD);

      expect(run.ok).toBe(false);
      const [job] = await jobRows();
      expect(job).toMatchObject({
        status: "FAILED",
        error: (run.error as Error).message,
      });
      // the job is counted, the documents are not
      const expected = expectedCounters({ totalIngestJobs: 1 });
      expect(await namespaceCounters(NS)).toEqual(expected.namespace);
      expect(await organizationCounters(ORG)).toEqual(expected.organization);
    });
  });
}
