import { db } from "@agentset/db/client";
import { webhookCache } from "@agentset/webhooks/server";

import { createWebhookSecret } from "../../webhook/secret";
import { webhookNotFound } from "./list";

/** Replaces the webhook's signing secret and returns the new one. */
export const regenerateWebhookSecret = async ({
  id,
  organizationId,
}: {
  id: string;
  organizationId: string;
}) => {
  const webhook = await db.webhook.findUnique({
    where: { id, organizationId },
    select: { id: true },
  });
  if (!webhook) throw webhookNotFound();

  const secret = createWebhookSecret();
  await db.webhook.update({ where: { id: webhook.id }, data: { secret } });

  await webhookCache.invalidateOrg(organizationId);

  return { secret };
};
