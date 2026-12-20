import type { z } from "zod/v4";
import { waitUntil } from "@vercel/functions";
import { nanoid } from "nanoid";

import type { createWebhookSchema } from "@agentset/webhooks";
import { db } from "@agentset/db/client";
import { sendEmail, WebhookAddedEmail } from "@agentset/emails";
import { logError } from "@agentset/utils";
import { WEBHOOK_ID_PREFIX } from "@agentset/webhooks";
import { webhookCache } from "@agentset/webhooks/server";

import { createWebhookSecret } from "../../webhook/secret";
import { webhookSelect } from "./list";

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
  const webhook = await db.webhook.create({
    data: {
      id: `${WEBHOOK_ID_PREFIX}${nanoid(24)}`,
      name,
      url,
      triggers,
      organizationId,
      secret: secret || createWebhookSecret(),
      namespaces: {
        ...(namespaceIds &&
          namespaceIds.length > 0 && {
            create: namespaceIds.map((namespaceId) => ({
              namespaceId,
            })),
          }),
      },
    },
    select: webhookSelect,
  });

  // Update organization webhookEnabled flag and get org details
  const organization = await db.organization.update({
    where: {
      id: organizationId,
    },
    data: {
      webhookEnabled: true,
    },
    select: {
      name: true,
      slug: true,
      members: {
        where: { role: "owner" },
        select: {
          user: {
            select: { email: true },
          },
        },
        take: 1,
      },
    },
  });

  // Send webhook added email to organization owner
  const ownerEmail = organization.members[0]?.user.email;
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
