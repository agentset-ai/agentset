import type { z } from "zod/v4";
import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";

import type { createWebhookSchema } from "@agentset/webhooks";
import { drizzleDb } from "@agentset/db/client";
import {
  firstOrThrow,
  namespaceWebhook as namespaceWebhookTable,
  organization as organizationTable,
  updateOrThrow,
  webhook as webhookTable,
  whereOf,
} from "@agentset/db/drizzle";
import { sendEmail, WebhookAddedEmail } from "@agentset/emails";
import { logError } from "@agentset/utils";
import { WEBHOOK_ID_PREFIX } from "@agentset/webhooks";
import { webhookCache } from "@agentset/webhooks/server";

import { createWebhookSecret } from "../../webhook/secret";
import { webhookColumns, webhookNamespaces } from "./list";

/**
 * Creates the webhook (`namespaceIds` raw, validated by the caller), turns
 * the organization's webhooks on and emails its owner in the background.
 */
export async function createWebhook({
  name,
  url,
  secret,
  triggers,
  namespaceIds,
  organizationId,
}: z.infer<typeof createWebhookSchema> & {
  organizationId: string;
}) {
  // the webhook and its namespace filter together (Prisma's nested create)
  const webhook = await drizzleDb.transaction(async (tx) => {
    const id = `${WEBHOOK_ID_PREFIX}${nanoid(24)}`;
    await tx.insert(webhookTable).values({
      id,
      name,
      url,
      triggers,
      organizationId,
      secret: secret || createWebhookSecret(),
    });
    if (namespaceIds && namespaceIds.length > 0) {
      await tx
        .insert(namespaceWebhookTable)
        .values(
          namespaceIds.map((namespaceId) => ({ namespaceId, webhookId: id })),
        );
    }
    return firstOrThrow(
      await tx.query.webhook.findFirst({
        where: whereOf({ id }),
        columns: webhookColumns,
        with: webhookNamespaces,
      }),
    );
  });

  // Update organization webhookEnabled flag and get org details
  const organization = await updateOrThrow(
    drizzleDb
      .update(organizationTable)
      .set({ webhookEnabled: true })
      .where(eq(organizationTable.id, organizationId))
      .returning({
        name: organizationTable.name,
        slug: organizationTable.slug,
      }),
    "Organization not found",
  );
  const owner = await drizzleDb.query.member.findFirst({
    where: whereOf({ organizationId, role: "owner" }),
    columns: {},
    with: { user: { columns: { email: true } } },
  });

  // Send webhook added email to organization owner
  const ownerEmail = owner?.user.email;
  if (ownerEmail) {
    waitUntil(
      sendEmail({
        subject: "New webhook added",
        email: ownerEmail,
        react: WebhookAddedEmail({
          email: ownerEmail,
          organization: {
            name: organization.name,
            slug: organization.slug,
          },
          webhook: {
            name: webhook.name,
          },
        }),
      }).catch((error: unknown) => {
        logError("Failed to send the webhook added email", error);
      }),
    );
  }

  // Invalidate webhook cache for organization
  await webhookCache.invalidateOrg(organizationId);

  return webhook;
}
