import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
import { getWebhookEvents, isTinybirdEnabled } from "@agentset/tinybird";

import { webhookNotFound } from "./list";

/**
 * The webhook's deliveries from Tinybird; none where delivery logs are off
 * (the EU region, or no Tinybird config).
 */
export const listWebhookEvents = async ({
  id,
  organizationId,
}: {
  id: string;
  organizationId: string;
}) => {
  const webhook = await drizzleDb.query.webhook.findFirst({
    where: whereOf({ id, organizationId }),
    columns: { id: true },
  });
  if (!webhook) throw webhookNotFound();

  if (!isTinybirdEnabled) return [];

  const events = await getWebhookEvents({ webhookId: webhook.id });
  return events.data;
};
