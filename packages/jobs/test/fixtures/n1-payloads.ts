/**
 * N-1 payloads: what the Prisma-era web app and tasks (before L4-05 and
 * L4-06) trigger. Runs queued before a deploy carry these, so the Drizzle tasks
 * must accept every one of them.
 */

const DATE = new Date("2026-01-01T00:00:00.000Z");

/**
 * The inline ingest job of a US process-document run: Prisma's
 * `ingestJob.findUnique({ include: { namespace: { select } } })` row.
 */
export const prismaInlineIngestJob = ({
  jobId,
  namespaceId,
  organizationId,
  stripeId,
  namespaceConfig,
}: {
  jobId: string;
  namespaceId: string;
  organizationId: string;
  stripeId: string;
  namespaceConfig: { embeddingConfig: unknown; vectorStoreConfig: unknown };
}) => ({
  id: jobId,
  tenantId: null,
  externalId: null,
  namespaceId,
  status: "PROCESSING",
  error: null,
  name: null,
  payload: { type: "TEXT", text: "Seed text", fileName: null },
  config: null,
  queuedAt: DATE,
  preProcessingAt: DATE,
  processingAt: DATE,
  completedAt: null,
  failedAt: null,
  workflowRunsIds: [],
  createdAt: DATE,
  updatedAt: DATE,
  namespace: {
    id: namespaceId,
    ...namespaceConfig,
    organization: { id: organizationId, plan: "pro", stripeId },
  },
});

/** Payloads per task (harness task names), ids as given. */
export const n1Payloads = ({
  jobId,
  documentId,
  namespaceId,
  organizationId,
  webhookId,
  inlineIngestJob,
}: {
  jobId: string;
  documentId: string;
  namespaceId: string;
  organizationId: string;
  webhookId: string;
  inlineIngestJob: ReturnType<typeof prismaInlineIngestJob>;
}) => ({
  // web app: triggerIngestionJob / triggerReIngestJob / triggerSeedDemoNamespace
  ingest: [{ jobId, organizationId }],
  reIngest: [{ jobId }],
  seedDemoNamespace: [
    { namespaceId, organizationId, templateId: "academic-research" },
  ],
  // US: the ingest job inline; EU: also by id (cleanup only on re-ingest)
  processDocument: {
    us: [
      { documentId, ingestJob: inlineIngestJob },
      { documentId, ingestJob: inlineIngestJob, cleanup: true },
    ],
    eu: [
      { documentId, ingestJob: inlineIngestJob },
      { documentId, ingestJobId: jobId },
      { documentId, ingestJobId: jobId, cleanup: true },
    ],
  },
  // web app (standalone delete) and delete-ingest-job (children)
  deleteDocument: [
    { documentId, updateCounters: true },
    { documentId, skipWebhooks: true },
    { documentId },
  ],
  // web app and delete-namespace (children)
  deleteIngestJob: [{ jobId }, { jobId, skipWebhooks: true }],
  deleteNamespace: [{ namespaceId }],
  deleteOrganization: [{ organizationId }],
  // triggerMeterOrgDocuments / triggerMeterOrgDocumentsBatch
  meterOrgDocuments: [{ organizationId }],
  // triggerSendWebhook: US the delivery inline; EU its ids (the event in
  // Redis), inline from before the EU payload change
  sendWebhook: (() => {
    const inline = {
      webhookId,
      eventId: "evt_n1",
      event: "document.ready",
      url: "https://hooks.example.test/n1",
      secret: "whsec_n1",
      payload: {
        id: "evt_n1",
        event: "document.ready",
        createdAt: DATE.toISOString(),
        data: { id: documentId },
      },
    };
    return {
      us: [inline],
      eu: [inline, { webhookId, eventId: "evt_n1" }],
    };
  })(),
});
