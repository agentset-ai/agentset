import ApiKeysPage from "@/features/api-keys/components/api-keys-page";
import { prefetchApiKeys } from "@/features/api-keys/hooks";
import { ensureOrganization } from "@/features/organizations/hooks";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_dashboard/$slug/settings/api-keys")({
  loader: async ({ context: { queryClient }, params }) => {
    const organization = await ensureOrganization(queryClient, params.slug);
    // members get no list (the page tells them so)
    if (organization?.isAdmin) {
      void prefetchApiKeys(queryClient, organization.id);
    }
  },
  head: () => pageHead("apiKeys"),
  component: ApiKeysPage,
});
