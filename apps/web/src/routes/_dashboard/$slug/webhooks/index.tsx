import { ensureOrganization } from "@/features/organizations/hooks";
import WebhooksPage from "@/features/webhooks/components/webhooks-page";
import { prefetchWebhooks } from "@/features/webhooks/hooks";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_dashboard/$slug/webhooks/")({
  loader: async ({ context: { queryClient }, params }) => {
    const organization = await ensureOrganization(queryClient, params.slug);
    if (organization) void prefetchWebhooks(queryClient, organization.id);
  },
  head: () => pageHead("webhooks"),
  component: WebhooksPage,
});
