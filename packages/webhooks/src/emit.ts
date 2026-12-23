import type { z } from "zod/v4";
import { nanoid } from "nanoid";

import type { DbOrTx } from "@agentset/db";
import { prefixId } from "@agentset/utils";

import type { CachedWebhook } from "./cache";
import type {
  DocumentEventPayload,
  DocumentWebhookTrigger,
  GenericWebhookEventData,
  IngestJobEventPayload,
  IngestJobWebhookTrigger,
  TriggerSendWebhookFn,
  WebhookTrigger,
} from "./types";
import { webhookCache } from "./cache";
import { WEBHOOK_EVENT_ID_PREFIX } from "./constants";
import { documentEventDataSchema, ingestJobEventDataSchema } from "./schemas";

export const transformDocumentEventData = (
  document: DocumentEventPayload,
): z.infer<typeof documentEventDataSchema> => {
  return documentEventDataSchema.parse({
    id: prefixId(document.id, "doc_"),
    name: document.name,
    namespaceId: document.namespaceId
      ? prefixId(document.namespaceId, "ns_")
      : document.namespaceId,
    organizationId: prefixId(document.organizationId, "org_"),
    status: document.status,
    source: document.source,
    totalCharacters: document.totalCharacters,
    totalChunks: document.totalChunks,
    totalPages: document.totalPages,
    error: document.error,
    createdAt: document.createdAt.toISOString(),
    updatedAt: document.updatedAt.toISOString(),
  });
};

export const transformIngestJobEventData = (
  ingestJob: IngestJobEventPayload,
): z.infer<typeof ingestJobEventDataSchema> => {
  return ingestJobEventDataSchema.parse({
    id: prefixId(ingestJob.id, "job_"),
    name: ingestJob.name,
    namespaceId: prefixId(ingestJob.namespaceId, "ns_"),
    organizationId: prefixId(ingestJob.organizationId, "org_"),
    status: ingestJob.status,
    error: ingestJob.error,
    createdAt: ingestJob.createdAt.toISOString(),
    updatedAt: ingestJob.updatedAt.toISOString(),
  });
};

export interface EmitWebhookParams {
  db: DbOrTx;
  triggerSendWebhook: TriggerSendWebhookFn;
  trigger: WebhookTrigger;
  organizationId: string;
  namespaceId?: string | undefined;
  data: GenericWebhookEventData;
}

// Webhook data needed for sending
export interface WebhookForSending {
  id: string;
  url: string;
  secret: string;
}

// Emit webhook for an organization
export const emitWebhook = async ({
  db,
  triggerSendWebhook,
  trigger,
  organizationId,
  namespaceId,
  data,
}: EmitWebhookParams) => {
  // Single query: fetch webhooks with org webhookEnabled check at DB level
  const webhooks = await getActiveWebhooks({
    db,
    organizationId,
    trigger,
    namespaceId,
  });

  if (webhooks.length === 0) {
    return;
  }

  // Prepare webhook payload
  const eventId = `${WEBHOOK_EVENT_ID_PREFIX}${nanoid(25)}`;
  const payload = {
    id: eventId,
    event: trigger,
    createdAt: new Date().toISOString(),
    data,
  };

  // Trigger webhook deliveries
  await triggerSendWebhook(
    webhooks.map((webhook) => ({
      webhookId: webhook.id,
      eventId,
      event: trigger,
      url: webhook.url,
      secret: webhook.secret,
      payload,
    })),
  );
};

// Send webhooks with pre-fetched webhook list (for bulk operations)
export const sendWebhooksWithCache = async ({
  triggerSendWebhook,
  trigger,
  webhooks,
  data,
}: {
  triggerSendWebhook: TriggerSendWebhookFn;
  trigger: WebhookTrigger;
  webhooks: WebhookForSending[];
  data: GenericWebhookEventData;
}) => {
  if (webhooks.length === 0) {
    return;
  }

  // Prepare webhook payload
  const eventId = `${WEBHOOK_EVENT_ID_PREFIX}${nanoid(25)}`;
  const payload = {
    id: eventId,
    event: trigger,
    createdAt: new Date().toISOString(),
    data,
  };

  // Trigger webhook deliveries
  await triggerSendWebhook(
    webhooks.map((webhook) => ({
      webhookId: webhook.id,
      eventId,
      event: trigger,
      url: webhook.url,
      secret: webhook.secret,
      payload,
    })),
  );
};

// Fetch all webhooks for an organization from DB
const fetchOrgWebhooksFromDb = async (
  db: DbOrTx,
  organizationId: string,
): Promise<CachedWebhook[]> => {
  const webhooks = await db.query.webhook.findMany({
    where: {
      organizationId,
      organization: { webhookEnabled: true },
    },
    columns: {
      id: true,
      url: true,
      secret: true,
      triggers: true,
      disabledAt: true,
    },
    with: {
      namespaces: {
        columns: { namespaceId: true },
      },
    },
  });

  return webhooks.map((w) => ({
    id: w.id,
    url: w.url,
    secret: w.secret,
    triggers: w.triggers as WebhookTrigger[],
    disabledAt: w.disabledAt?.toISOString() ?? null,
    namespaceIds: w.namespaces.map((n) => n.namespaceId),
  }));
};

// Filter webhooks by trigger and namespace
const filterWebhooks = (
  webhooks: CachedWebhook[],
  trigger: WebhookTrigger,
  namespaceId?: string,
): WebhookForSending[] => {
  return webhooks
    .filter((w) => {
      // Must be enabled
      if (w.disabledAt) return false;
      // Must have the trigger
      if (!w.triggers.includes(trigger)) return false;
      // Namespace filtering: if webhook has no namespaces, it applies to all
      // If it has namespaces, the namespaceId must match one of them
      if (namespaceId && w.namespaceIds.length > 0) {
        if (!w.namespaceIds.includes(namespaceId)) return false;
      }
      return true;
    })
    .map((w) => ({ id: w.id, url: w.url, secret: w.secret }));
};

// Get active webhooks for an organization and trigger (for bulk operations)
export const getActiveWebhooks = async ({
  db,
  organizationId,
  trigger,
  namespaceId,
}: {
  db: DbOrTx;
  organizationId: string;
  trigger: WebhookTrigger;
  namespaceId?: string | undefined;
}): Promise<WebhookForSending[]> => {
  // Try cache first
  let webhooks = await webhookCache.getOrgWebhooks(organizationId);

  if (!webhooks) {
    // Cache miss - fetch from DB and populate cache
    webhooks = await fetchOrgWebhooksFromDb(db, organizationId);
    // Don't await cache write to avoid blocking
    void webhookCache.setOrgWebhooks(organizationId, webhooks);
  }

  // Filter in memory
  return filterWebhooks(webhooks, trigger, namespaceId);
};

export interface EmitDocumentWebhookParams {
  db: DbOrTx;
  triggerSendWebhook: TriggerSendWebhookFn;
  trigger: DocumentWebhookTrigger;
  document: DocumentEventPayload;
}

// Helper to emit document webhook with validation
export const emitDocumentWebhook = async ({
  db,
  triggerSendWebhook,
  trigger,
  document,
}: EmitDocumentWebhookParams) => {
  // Transform and validate the document data
  const data = transformDocumentEventData(document);

  await emitWebhook({
    db,
    triggerSendWebhook,
    trigger,
    organizationId: document.organizationId,
    namespaceId: document.namespaceId,
    data,
  });
};

export interface EmitBulkDocumentWebhooksParams {
  db: DbOrTx;
  triggerSendWebhook: TriggerSendWebhookFn;
  trigger: DocumentWebhookTrigger;
  documents: DocumentEventPayload[];
  organizationId: string;
  namespaceId?: string | undefined;
}

/**
 * Emit webhooks for multiple documents in bulk.
 * Fetches webhooks once and sends to all matching documents.
 */
export const emitBulkDocumentWebhooks = async ({
  db,
  triggerSendWebhook,
  trigger,
  documents,
  organizationId,
  namespaceId,
}: EmitBulkDocumentWebhooksParams) => {
  if (documents.length === 0) {
    return;
  }

  // Fetch webhooks once for all documents
  const webhooks = await getActiveWebhooks({
    db,
    organizationId,
    trigger,
    namespaceId,
  });

  if (webhooks.length === 0) {
    return;
  }

  // Send webhooks for each document using the cached webhook list
  await Promise.all(
    documents.map((document) => {
      const data = transformDocumentEventData(document);
      return sendWebhooksWithCache({
        triggerSendWebhook,
        trigger,
        webhooks,
        data,
      });
    }),
  );
};

export interface EmitBulkIngestJobWebhooksParams {
  db: PrismaClient;
  triggerSendWebhook: TriggerSendWebhookFn;
  trigger: IngestJobWebhookTrigger;
  ingestJobs: IngestJobEventPayload[];
  organizationId: string;
  namespaceId?: string;
}

/**
 * Emit webhooks for multiple ingest jobs in bulk.
 * Fetches webhooks once and sends to all matching ingest jobs.
 */
export const emitBulkIngestJobWebhooks = async ({
  db,
  triggerSendWebhook,
  trigger,
  ingestJobs,
  organizationId,
  namespaceId,
}: EmitBulkIngestJobWebhooksParams) => {
  if (ingestJobs.length === 0) {
    return;
  }

  // Fetch webhooks once for all ingest jobs
  const webhooks = await getActiveWebhooks({
    db,
    organizationId,
    trigger,
    namespaceId,
  });

  if (webhooks.length === 0) {
    return;
  }

  // Send webhooks for each ingest job using the cached webhook list
  await Promise.all(
    ingestJobs.map((ingestJob) => {
      const data = transformIngestJobEventData(ingestJob);
      return sendWebhooksWithCache({
        triggerSendWebhook,
        trigger,
        webhooks,
        data,
      });
    }),
  );
};

export interface EmitIngestJobWebhookParams {
  db: DbOrTx;
  triggerSendWebhook: TriggerSendWebhookFn;
  trigger: IngestJobWebhookTrigger;
  ingestJob: IngestJobEventPayload;
}

// Helper to emit ingest job webhook with validation
export const emitIngestJobWebhook = async ({
  db,
  triggerSendWebhook,
  trigger,
  ingestJob,
}: EmitIngestJobWebhookParams) => {
  // Transform and validate the ingest job data
  const data = transformIngestJobEventData(ingestJob);

  await emitWebhook({
    db,
    triggerSendWebhook,
    trigger,
    organizationId: ingestJob.organizationId,
    namespaceId: ingestJob.namespaceId,
    data,
  });
};
