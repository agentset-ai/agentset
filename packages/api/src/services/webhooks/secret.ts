import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  updateOrThrow,
  webhook as webhookTable,
  whereOf,
} from "@agentset/db/drizzle";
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
  const webhook = await drizzleDb.query.webhook.findFirst({
    where: whereOf({ id, organizationId }),
    columns: { id: true },
  });
  if (!webhook) throw webhookNotFound();

  const secret = createWebhookSecret();
  await updateOrThrow(
    drizzleDb
      .update(webhookTable)
      .set({ secret })
      .where(eq(webhookTable.id, webhook.id))
      .returning({ id: webhookTable.id }),
    "Webhook not found",
  );

  await webhookCache.invalidateOrg(organizationId);

  return { secret };
};
