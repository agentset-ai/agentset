import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  updateOrThrow,
  webhook as webhookTable,
  whereOf,
} from "@agentset/db/drizzle";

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
  const webhook = await drizzleDb.query.webhook.findFirst({
    where: whereOf({ id, organizationId }),
    columns: { id: true },
  });
  if (!webhook) throw webhookNotFound();

  await updateOrThrow(
    drizzleDb
      .delete(webhookTable)
      .where(eq(webhookTable.id, webhook.id))
      .returning({ id: webhookTable.id }),
    "Webhook not found",
  );

  await toggleWebhooksForOrganization({ organizationId });
};
