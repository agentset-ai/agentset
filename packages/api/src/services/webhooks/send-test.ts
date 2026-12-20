import { nanoid } from "nanoid";

import type { WebhookTrigger } from "@agentset/webhooks";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
import { triggerSendWebhook } from "@agentset/jobs";
import {
  WEBHOOK_EVENT_ID_PREFIX,
  webhookPayloadSchema,
} from "@agentset/webhooks";

import { samplePayload } from "../../webhook/sample-events/payload";
import { webhookNotFound } from "./list";

/** Queues a delivery of the trigger's sample event to the webhook. */
export const sendTestWebhook = async ({
  id,
  organizationId,
  trigger,
}: {
  id: string;
  organizationId: string;
  trigger: WebhookTrigger;
}) => {
  const webhook = await drizzleDb.query.webhook.findFirst({
    where: whereOf({ id, organizationId }),
    columns: { id: true, url: true, secret: true },
  });
  if (!webhook) throw webhookNotFound();

  const payload = webhookPayloadSchema.parse({
    id: `${WEBHOOK_EVENT_ID_PREFIX}${nanoid(25)}`,
    event: trigger,
    createdAt: new Date().toISOString(),
    data: samplePayload[trigger],
  });

  await triggerSendWebhook({
    webhookId: webhook.id,
    eventId: payload.id,
    event: trigger,
    url: webhook.url,
    secret: webhook.secret,
    payload,
  });
};
