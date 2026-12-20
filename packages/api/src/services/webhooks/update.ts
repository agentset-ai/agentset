import type { z } from "zod/v4";

import type { updateWebhookSchema } from "@agentset/webhooks";
import { db } from "@agentset/db/client";
import { webhookCache } from "@agentset/webhooks/server";

import { webhookNotFound, webhookSelect } from "./list";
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
  const existing = await db.webhook.findUnique({
    where: { id, organizationId },
  });
  if (!existing) throw webhookNotFound();

  await validateWebhook({ input, organizationId, webhook: existing });

  const { name, url, triggers, namespaceIds } = input;
  const webhook = await db.webhook.update({
    where: { id, organizationId },
    data: {
      ...(name && { name }),
      ...(url && { url }),
      ...(triggers && { triggers }),
      ...(namespaceIds !== undefined && {
        namespaces: {
          deleteMany: {},
          ...(namespaceIds.length > 0 && {
            create: namespaceIds.map((namespaceId) => ({ namespaceId })),
          }),
        },
      }),
    },
    select: webhookSelect,
  });

  await webhookCache.invalidateOrg(organizationId);

  return webhook;
}
