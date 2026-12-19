import type { z } from "zod/v4";

import type {
  DOCUMENT_LEVEL_WEBHOOK_TRIGGERS,
  INGEST_JOB_LEVEL_WEBHOOK_TRIGGERS,
  WEBHOOK_TRIGGERS,
} from "./constants";
import type {
  documentEventInputSchema,
  ingestJobEventInputSchema,
  webhookEventSchema,
  WebhookSchema,
} from "./schemas";

// Trigger types
export type WebhookTrigger = (typeof WEBHOOK_TRIGGERS)[number];
export type DocumentWebhookTrigger =
  (typeof DOCUMENT_LEVEL_WEBHOOK_TRIGGERS)[number];
export type IngestJobWebhookTrigger =
  (typeof INGEST_JOB_LEVEL_WEBHOOK_TRIGGERS)[number];

// Webhook configuration type
export type WebhookProps = z.infer<typeof WebhookSchema>;

// Full webhook event type (discriminated union for all events)
export type WebhookEvent = z.infer<typeof webhookEventSchema>;

// Input types for emit functions (accepts Date objects from DB)
export type DocumentEventPayload = z.infer<typeof documentEventInputSchema>;
export type IngestJobEventPayload = z.infer<typeof ingestJobEventInputSchema>;

// Generic webhook event data for emit functions
export interface GenericWebhookEventData {
  [key: string]: unknown;
}

// One webhook delivery, as handed to the send-webhook trigger
export interface SendWebhookBody {
  webhookId: string;
  eventId: string;
  event: WebhookTrigger;
  url: string;
  secret: string;
  payload: unknown;
}

// Injected by callers (implemented by `triggerSendWebhook` in @agentset/jobs)
export type TriggerSendWebhookFn = (
  body: SendWebhookBody | SendWebhookBody[],
) => Promise<unknown>;
