import type { Webhook } from "@agentset/db/types";
import type { WebhookTrigger } from "@agentset/webhooks";
import { prefixId } from "@agentset/utils";

// `triggers: unknown`: Prisma rows type the JSON column as JsonValue
type WebhookRow = Pick<
  Webhook,
  "id" | "name" | "url" | "secret" | "disabledAt"
> & { triggers: unknown; namespaces: { namespaceId: string }[] };

/**
 * A webhook as the dashboard lists it: its namespace filter as prefixed
 * ids (the form of every namespace id it shows) and never the signing
 * secret (RT-S3).
 */
export const toDashboardWebhook = ({
  id,
  name,
  url,
  triggers,
  disabledAt,
  namespaces,
}: WebhookRow) => ({
  id,
  name,
  url,
  triggers: triggers as WebhookTrigger[],
  disabledAt,
  namespaceIds: namespaces.map(({ namespaceId }) =>
    prefixId(namespaceId, "ns_"),
  ),
});

/** The same with its signing secret, for admins (RT-S3). */
export const toAdminWebhook = (webhook: WebhookRow) => ({
  ...toDashboardWebhook(webhook),
  secret: webhook.secret,
});
