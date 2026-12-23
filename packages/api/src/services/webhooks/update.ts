import type { z } from "zod/v4";
import { and, eq } from "drizzle-orm";

import type { updateWebhookSchema } from "@agentset/webhooks";
import { drizzleDb } from "@agentset/db/client";
import {
  firstOrThrow,
  namespaceWebhook as namespaceWebhookTable,
  updateOrThrow,
  webhook as webhookTable,
  whereOf,
} from "@agentset/db/drizzle";
import { webhookCache } from "@agentset/webhooks/server";

import { webhookColumns, webhookNamespaces, webhookNotFound } from "./list";
import { validateWebhook } from "./validate";

/**
 * Updates the fields given (`namespaceIds` raw; `[]` clears the filter).
 * The secret only changes through `regenerateWebhookSecret`.
 */
export async function updateWebhook({
  id,
  organizationId,
  input,
}: {
  id: string;
  organizationId: string;
  input: Omit<z.infer<typeof updateWebhookSchema>, "secret">;
}) {
  const existing = await drizzleDb.query.webhook.findFirst({
    where: whereOf({ id, organizationId }),
    columns: { id: true },
  });
  if (!existing) throw webhookNotFound();

  await validateWebhook({ input, organizationId, webhook: existing });

  const { name, url, triggers, namespaceIds } = input;
  const changes = {
    ...(name && { name }),
    ...(url && { url }),
    ...(triggers && { triggers }),
  };
  // the fields and the namespace filter together (Prisma's nested write)
  const webhook = await drizzleDb.transaction(async (tx) => {
    // nothing to set: no update (Prisma left updatedAt as it was)
    if (Object.keys(changes).length > 0) {
      await updateOrThrow(
        tx
          .update(webhookTable)
          .set(changes)
          .where(
            and(
              eq(webhookTable.id, id),
              eq(webhookTable.organizationId, organizationId),
            ),
          )
          .returning({ id: webhookTable.id }),
        "Webhook not found",
      );
    }
    if (namespaceIds !== undefined) {
      // a port of the nested deleteMany: this webhook's links, any number
      // ast-grep-ignore: drizzle-r8-returning
      await tx
        .delete(namespaceWebhookTable)
        .where(eq(namespaceWebhookTable.webhookId, id));
      if (namespaceIds.length > 0) {
        await tx
          .insert(namespaceWebhookTable)
          .values(
            namespaceIds.map((namespaceId) => ({ namespaceId, webhookId: id })),
          );
      }
    }
    return firstOrThrow(
      await tx.query.webhook.findFirst({
        where: whereOf({ id, organizationId }),
        columns: webhookColumns,
        with: webhookNamespaces,
      }),
      "Webhook not found",
    );
  });

  await webhookCache.invalidateOrg(organizationId);

  return webhook;
}
