import type { Webhook } from "@agentset/db/types";
import type { WebhookTrigger } from "@agentset/webhooks";
import { prefixId } from "@agentset/utils";

/** A webhook as the services read it (the list leaves out the secret). */
type WebhookRow = Pick<
  Webhook,
  "id" | "name" | "url" | "triggers" | "disabledAt"
> & { namespaces: { namespaceId: string }[] };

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
export const toAdminWebhook = (
  webhook: WebhookRow & Pick<Webhook, "secret">,
) => ({
  ...toDashboardWebhook(webhook),
  secret: webhook.secret,
});
