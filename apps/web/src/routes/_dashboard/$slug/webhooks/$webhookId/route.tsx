import { ensureOrganization } from "@/features/organizations/hooks";
import WebhookDetailLayout from "@/features/webhooks/components/webhook-detail-layout";
import { prefetchWebhook } from "@/features/webhooks/hooks";
import { createFileRoute, Outlet } from "@tanstack/react-router";

/** A webhook's header and tabs (event logs, configuration). */
export const Route = createFileRoute("/_dashboard/$slug/webhooks/$webhookId")({
  loader: async ({ context: { queryClient }, params }) => {
    const organization = await ensureOrganization(queryClient, params.slug);
    if (organization) {
      void prefetchWebhook(queryClient, organization.id, params.webhookId);
    }
  },
  component: () => (
    <WebhookDetailLayout>
      <Outlet />
    </WebhookDetailLayout>
  ),
});
