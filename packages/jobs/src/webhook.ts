import type {
  DocumentEventPayload,
  DocumentWebhookTrigger,
  IngestJobEventPayload,
  IngestJobWebhookTrigger,
} from "@agentset/webhooks";
import {
  emitBulkDocumentWebhooks as emitBulkDocumentWebhooksBase,
  emitBulkIngestJobWebhooks as emitBulkIngestJobWebhooksBase,
  emitDocumentWebhook as emitDocumentWebhookBase,
  emitIngestJobWebhook as emitIngestJobWebhookBase,
} from "@agentset/webhooks/server";

import { getDrizzle } from "./db";
import { triggerSendWebhook } from "./schema";

export const emitDocumentWebhook = async ({
  trigger,
  document,
}: {
  trigger: DocumentWebhookTrigger;
  document: DocumentEventPayload;
}) => {
  const db = getDrizzle();
  return emitDocumentWebhookBase({
    db,
    triggerSendWebhook,
    trigger,
    document,
  });
};

export const emitIngestJobWebhook = async ({
  trigger,
  ingestJob,
}: {
  trigger: IngestJobWebhookTrigger;
  ingestJob: IngestJobEventPayload;
}) => {
  const db = getDrizzle();
  return emitIngestJobWebhookBase({
    db,
    triggerSendWebhook,
    trigger,
    ingestJob,
  });
};

/**
 * Emit webhooks for multiple ingest jobs in bulk (jobs context).
 * Fetches webhooks once and sends to all matching ingest jobs.
 */
export const emitBulkIngestJobWebhooks = async ({
  trigger,
  ingestJobs,
  organizationId,
  namespaceId,
}: {
  trigger: IngestJobWebhookTrigger;
  ingestJobs: IngestJobEventPayload[];
  organizationId: string;
  namespaceId?: string;
}) => {
  const db = getDb();
  return emitBulkIngestJobWebhooksBase({
    db,
    triggerSendWebhook,
    trigger,
    ingestJobs,
    organizationId,
    namespaceId,
  });
};

/**
 * Emit webhooks for multiple documents in bulk (jobs context).
 * Fetches webhooks once and sends to all matching documents.
 */
export const emitBulkDocumentWebhooks = async ({
  trigger,
  documents,
  organizationId,
  namespaceId,
}: {
  trigger: DocumentWebhookTrigger;
  documents: DocumentEventPayload[];
  organizationId: string;
  namespaceId?: string;
}) => {
  const db = getDrizzle();
  return emitBulkDocumentWebhooksBase({
    db,
    triggerSendWebhook,
    trigger,
    documents,
    organizationId,
    namespaceId,
  });
};
