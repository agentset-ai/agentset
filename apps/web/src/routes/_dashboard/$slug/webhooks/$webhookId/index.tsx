import { ensureOrganization } from "@/features/organizations/hooks";
import WebhookDetailPage from "@/features/webhooks/components/webhook-detail-page";
import { prefetchWebhookEvents } from "@/features/webhooks/hooks";
import { createFileRoute } from "@tanstack/react-router";

import { REGION_FEATURES } from "@agentset/utils";

export const Route = createFileRoute("/_dashboard/$slug/webhooks/$webhookId/")({
  loader: async ({ context: { queryClient }, params }) => {
    // the page shows no logs where the region keeps none
    if (!REGION_FEATURES.webhookDeliveryLogs) return;
    const organization = await ensureOrganization(queryClient, params.slug);
    if (organization) {
      void prefetchWebhookEvents(
        queryClient,
        organization.id,
        params.webhookId,
      );
    }
  },
  component: WebhookDetailPage,
});
