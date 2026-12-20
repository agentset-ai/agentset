import { db } from "@agentset/db/client";

import { webhookNotFound } from "./list";
import { toggleWebhooksForOrganization } from "./toggle";

/** Deletes one of the organization's webhooks (another organization's → 404). */
export const deleteWebhook = async ({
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

  await db.webhook.delete({ where: { id: webhook.id } });

  await toggleWebhooksForOrganization({ organizationId });
};
