import { db } from "@agentset/db/client";
import { webhookCache } from "@agentset/webhooks/server";

import { webhookNotFound } from "./list";

/** Turns the organization's webhooks on while one of them is enabled. */
export const toggleWebhooksForOrganization = async ({
  organizationId,
}: {
  organizationId: string;
}) => {
  const activeWebhooksCount = await db.webhook.count({
    where: {
      organizationId,
      disabledAt: null,
    },
  });

  await db.organization.update({
    where: {
      id: organizationId,
    },
    data: {
      webhookEnabled: activeWebhooksCount > 0,
    },
  });

  await webhookCache.invalidateOrg(organizationId);
};

/** Disables the webhook, or enables it with its failure count reset. */
export const toggleWebhook = async ({
  id,
  organizationId,
}: {
  id: string;
  organizationId: string;
}) => {
  const webhook = await db.webhook.findUnique({
    where: { id, organizationId },
    select: { disabledAt: true },
  });
  if (!webhook) throw webhookNotFound();

  const updated = await db.webhook.update({
    where: { id },
    data: {
      disabledAt: webhook.disabledAt ? null : new Date(),
      ...(webhook.disabledAt && {
        consecutiveFailures: 0,
        lastFailedAt: null,
      }),
    },
    select: { disabledAt: true },
  });

  await toggleWebhooksForOrganization({ organizationId });

  return updated;
};
