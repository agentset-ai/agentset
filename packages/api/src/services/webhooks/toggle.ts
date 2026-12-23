import { and, eq, isNull } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  organization as organizationTable,
  updateOrThrow,
  webhook as webhookTable,
  whereOf,
} from "@agentset/db/drizzle";
import { webhookCache } from "@agentset/webhooks/server";

import { webhookNotFound } from "./list";

/** Turns the organization's webhooks on while one of them is enabled. */
export const toggleWebhooksForOrganization = async ({
  organizationId,
}: {
  organizationId: string;
}) => {
  const activeWebhooksCount = await drizzleDb.$count(
    webhookTable,
    and(
      eq(webhookTable.organizationId, organizationId),
      isNull(webhookTable.disabledAt),
    ),
  );

  await updateOrThrow(
    drizzleDb
      .update(organizationTable)
      .set({ webhookEnabled: activeWebhooksCount > 0 })
      .where(eq(organizationTable.id, organizationId))
      .returning({ id: organizationTable.id }),
    "Organization not found",
  );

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
  const webhook = await drizzleDb.query.webhook.findFirst({
    where: whereOf({ id, organizationId }),
    columns: { disabledAt: true },
  });
  if (!webhook) throw webhookNotFound();

  const updated = await updateOrThrow(
    drizzleDb
      .update(webhookTable)
      .set({
        disabledAt: webhook.disabledAt ? null : new Date(),
        ...(webhook.disabledAt && {
          consecutiveFailures: 0,
          lastFailedAt: null,
        }),
      })
      .where(
        and(
          eq(webhookTable.id, id),
          eq(webhookTable.organizationId, organizationId),
        ),
      )
      .returning({ disabledAt: webhookTable.disabledAt }),
    "Webhook not found",
  );

  await toggleWebhooksForOrganization({ organizationId });

  return updated;
};
