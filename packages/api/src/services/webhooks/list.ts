import { db } from "@agentset/db/client";

import { AgentsetApiError } from "../../errors";

/** Another organization's webhook, or none (404). */
export const webhookNotFound = () =>
  new AgentsetApiError({ code: "not_found", message: "Webhook not found" });

/** What the webhook procedures read of a webhook. */
export const webhookSelect = {
  id: true,
  name: true,
  url: true,
  secret: true,
  triggers: true,
  disabledAt: true,
  namespaces: { select: { namespaceId: true } },
} as const;

/** The organization's webhooks, newest first. */
export const listWebhooks = async ({
  organizationId,
}: {
  organizationId: string;
}) =>
  await db.webhook.findMany({
    where: { organizationId },
    select: webhookSelect,
    orderBy: { createdAt: "desc" },
  });

/** One of the organization's webhooks with its delivery state. */
export const getWebhook = async ({
  id,
  organizationId,
}: {
  id: string;
  organizationId: string;
}) => {
  const webhook = await db.webhook.findUnique({
    where: { id, organizationId },
    select: {
      ...webhookSelect,
      consecutiveFailures: true,
      lastFailedAt: true,
      createdAt: true,
    },
  });
  if (!webhook) throw webhookNotFound();
  return webhook;
};
