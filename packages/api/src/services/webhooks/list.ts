import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

import { AgentsetApiError } from "../../errors";

/** Another organization's webhook, or none (404). */
export const webhookNotFound = () =>
  new AgentsetApiError({ code: "not_found", message: "Webhook not found" });

/** What the dashboard lists of a webhook: never its secret (RT-S3). */
const webhookListColumns = {
  id: true,
  name: true,
  url: true,
  triggers: true,
  disabledAt: true,
} as const;

/** What the webhook procedures read of a webhook, with its secret. */
export const webhookColumns = { ...webhookListColumns, secret: true } as const;

/** Its namespace filter (the join rows' namespace ids). */
export const webhookNamespaces = {
  namespaces: { columns: { namespaceId: true } },
} as const;

/** The organization's webhooks, newest first, without their secrets. */
export const listWebhooks = async ({
  organizationId,
}: {
  organizationId: string;
}) =>
  await drizzleDb.query.webhook.findMany({
    where: whereOf({ organizationId }),
    columns: webhookListColumns,
    with: webhookNamespaces,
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
  const webhook = await drizzleDb.query.webhook.findFirst({
    where: whereOf({ id, organizationId }),
    columns: {
      ...webhookColumns,
      consecutiveFailures: true,
      lastFailedAt: true,
      createdAt: true,
    },
    with: webhookNamespaces,
  });
  if (!webhook) throw webhookNotFound();
  return webhook;
};
