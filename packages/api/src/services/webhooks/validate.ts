import type { z } from "zod/v4";

import type { Webhook } from "@agentset/db/types";
import type { createWebhookSchema } from "@agentset/webhooks";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

import { AgentsetApiError } from "../../errors";

/**
 * Rejects a URL another of the organization's webhooks has (409) and
 * namespaces outside the organization (400). `namespaceIds` are raw.
 */
export async function validateWebhook({
  input,
  organizationId,
  webhook,
}: {
  input: Partial<z.infer<typeof createWebhookSchema>>;
  organizationId: string;
  webhook?: Pick<Webhook, "id">;
}) {
  const { url, namespaceIds } = input;

  // Check for duplicate URL in the organization
  if (url) {
    const webhookUrlExists = await drizzleDb.query.webhook.findFirst({
      where: whereOf({
        organizationId,
        url,
        ...(webhook && { id: { ne: webhook.id } }),
      }),
      columns: { id: true },
    });

    if (webhookUrlExists) {
      throw new AgentsetApiError({
        code: "conflict",
        message: "A Webhook with this URL already exists.",
      });
    }
  }

  // Validate namespace IDs belong to this organization
  if (namespaceIds && namespaceIds.length > 0) {
    const namespaces = await drizzleDb.query.namespace.findMany({
      where: whereOf({ id: { in: namespaceIds }, organizationId }),
      columns: { id: true },
    });

    if (namespaces.length !== namespaceIds.length) {
      throw new AgentsetApiError({
        code: "bad_request",
        message:
          "Invalid namespace IDs provided. Please check the namespaces you are adding the webhook to.",
      });
    }
  }
}
