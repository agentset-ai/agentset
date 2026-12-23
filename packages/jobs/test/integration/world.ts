/**
 * Two organizations for the task tests: ORG (a pro plan with a Stripe
 * customer and an all-namespaces webhook) with namespaces NS and NS2, and
 * OTHER_ORG with OTHER_NS, whose rows no task on ORG may touch.
 */
import { createSeeder, seedDate } from "@agentset/test-utils/seed";

import { setRedisJson, sql } from "./harness";

export const ORG = "orgjobs";
export const OTHER_ORG = "orgother";
export const NS = "nsjobs";
export const NS2 = "nsjobs2";
export const OTHER_NS = "nsother";
export const WEBHOOK = "whjobs";
export const OTHER_WEBHOOK = "whother";
export const STRIPE_CUSTOMER = "cus_jobs";

export const NAMESPACE_CONFIG = {
  embeddingConfig: {
    provider: "MANAGED_OPENAI",
    model: "text-embedding-3-large",
  },
  vectorStoreConfig: {
    provider: "TURBOPUFFER",
    apiKey: "tpuf_test_key",
    region: "aws-eu-central-1",
  },
};

/** What US ingest jobs pass process-document inline (EU: the job's id). */
export const INLINE_INGEST_JOB = {
  id: "job1",
  config: { metadata: { topic: "inline" } },
  namespace: {
    id: NS,
    ...NAMESPACE_CONFIG,
    organization: { id: ORG, plan: "pro", stripeId: STRIPE_CUSTOMER },
  },
};

export type Seeder = ReturnType<typeof createSeeder>;

/** Counters every seeded organization and namespace starts with. */
export const START = {
  totalNamespaces: 2,
  totalIngestJobs: 10,
  totalDocuments: 20,
  totalPages: 100,
  deletedPages: 5,
};

export const seedWorld = async () => {
  const seed = createSeeder();
  const counters = {
    totalIngestJobs: START.totalIngestJobs,
    totalDocuments: START.totalDocuments,
    totalPages: START.totalPages,
  };
  for (const [id, slug] of [
    [ORG, "jobs"],
    [OTHER_ORG, "other"],
  ] as const) {
    await seed.organization({
      id,
      slug,
      plan: "pro",
      stripeId: id === ORG ? STRIPE_CUSTOMER : null,
      webhookEnabled: true,
      totalNamespaces: START.totalNamespaces,
      deletedPages: START.deletedPages,
      ...counters,
    });
  }
  for (const [id, organizationId] of [
    [NS, ORG],
    [NS2, ORG],
    [OTHER_NS, OTHER_ORG],
  ] as const) {
    await seed.namespace({
      id,
      organizationId,
      slug: id,
      ...NAMESPACE_CONFIG,
      ...counters,
    });
  }
  for (const [id, organizationId] of [
    [WEBHOOK, ORG],
    [OTHER_WEBHOOK, OTHER_ORG],
  ] as const) {
    await seed.webhook({
      id,
      organizationId,
      triggers: [
        "document.queued",
        "document.queued_for_resync",
        "document.processing",
        "document.ready",
        "document.error",
        "document.deleted",
        "ingest_job.queued",
        "ingest_job.processing",
        "ingest_job.ready",
        "ingest_job.error",
        "ingest_job.deleted",
      ],
    });
  }
  return seed;
};

export interface Counters {
  totalNamespaces?: number;
  totalIngestJobs: number;
  totalDocuments: number;
  totalPages: number;
  deletedPages?: number;
}

export const organizationCounters = async (id: string) =>
  (
    await sql<Required<Counters>>(
      `SELECT "totalNamespaces", "totalIngestJobs", "totalDocuments",
              "totalPages", "deletedPages"
         FROM organization WHERE id = $1`,
      [id],
    )
  )[0];

export const namespaceCounters = async (id: string) =>
  (
    await sql<Counters>(
      `SELECT "totalIngestJobs", "totalDocuments", "totalPages"
         FROM namespace WHERE id = $1`,
      [id],
    )
  )[0];

/** Counters of ORG/NS changed by `delta`; the rest as seeded. */
export const expectedCounters = (delta: Partial<Required<Counters>> = {}) => {
  const add = (key: keyof Required<Counters>) => START[key] + (delta[key] ?? 0);
  return {
    organization: {
      totalNamespaces: add("totalNamespaces"),
      totalIngestJobs: add("totalIngestJobs"),
      totalDocuments: add("totalDocuments"),
      totalPages: add("totalPages"),
      deletedPages: add("deletedPages"),
    },
    namespace: {
      totalIngestJobs: add("totalIngestJobs"),
      totalDocuments: add("totalDocuments"),
      totalPages: add("totalPages"),
    },
  };
};

/** OTHER_ORG, OTHER_NS and NS2 keep their seeded counters. */
export const untouchedCounters = async () => ({
  otherOrganization: await organizationCounters(OTHER_ORG),
  otherNamespace: await namespaceCounters(OTHER_NS),
  sibling: await namespaceCounters(NS2),
});

export const UNTOUCHED = {
  otherOrganization: expectedCounters().organization,
  otherNamespace: expectedCounters().namespace,
  sibling: expectedCounters().namespace,
};

/** Status, error and timestamps of a row (timestamps as booleans: set?). */
export const statusOf = async (table: "ingest_job" | "document", id: string) =>
  (
    await sql<{
      status: string;
      error: string | null;
      preProcessingAt: boolean;
      processingAt: boolean;
      completedAt: boolean;
      failedAt: boolean;
    }>(
      `SELECT status, error,
              "preProcessingAt" IS NOT NULL AS "preProcessingAt",
              "processingAt" IS NOT NULL AS "processingAt",
              "completedAt" IS NOT NULL AS "completedAt",
              "failedAt" IS NOT NULL AS "failedAt"
         FROM "${table}" WHERE id = $1`,
      [id],
    )
  )[0];

export const ingestJobRow = (seed: Seeder, row: Record<string, unknown>) =>
  seed.ingestJob({ namespaceId: NS, ...row });

export const documentRow = (seed: Seeder, row: Record<string, unknown>) =>
  seed.document({
    namespaceId: NS,
    status: "COMPLETED",
    completedAt: seedDate(30),
    ...row,
  });

/** Turbopuffer namespace of NS (with a tenant: `as_<ns>_<tenant>`). */
export const vectorNamespace = (namespaceId = NS, tenantId?: string) =>
  `turbopuffer:as_${namespaceId}${tenantId ? `_${tenantId}` : ""}`;

export const chunksKey = (namespaceId: string, documentId: string) =>
  `namespaces/${namespaceId}/documents/${documentId}/chunks.json`;

/** The failure message EU stores for errors without a fixed job message. */
export const EU_FAILED_MESSAGE =
  "Processing failed. Please try again, or contact support if it keeps happening.";

/**
 * The document error when the partition API answers /ingest with `status`
 * (`partition.status`).
 */
export const refusedPartitionError = (region: "us" | "eu", status: number) =>
  region === "eu"
    ? EU_FAILED_MESSAGE
    : `Partition API /ingest returned HTTP ${status}: no error message`;

/** Redis key of a partition batch; the API returns it as `batch_template`. */
export const batchTemplate = (documentId: string) =>
  `partition:${documentId}:[BATCH_INDEX]`;

/**
 * A successful partition of the requested document (/ingest): its chunks in
 * one Redis batch, pages from `totalPages` or the characters / 1000.
 */
export const partitionResult =
  ({
    chunks = ["first chunk", "second chunk"],
    totalCharacters = 2500,
    totalPages,
  }: {
    chunks?: string[];
    totalCharacters?: number;
    totalPages?: number;
  } = {}) =>
  async (body: Record<string, unknown>) => {
    const documentId = String(body.document_id);
    await setRedisJson(
      batchTemplate(documentId).replace("[BATCH_INDEX]", "0"),
      chunks.map((text, index) => ({
        id: `${documentId}_chunk${index}`,
        text,
        metadata: { sequence_number: index },
      })),
    );
    return {
      status: 200,
      metadata: { filetype: "text/plain", size_in_bytes: 1234 },
      total_characters: totalCharacters,
      total_chunks: chunks.length,
      total_batches: 1,
      ...(totalPages !== undefined && { total_pages: totalPages }),
      results_id: `results_${documentId}`,
      batch_template: batchTemplate(documentId),
    };
  };
