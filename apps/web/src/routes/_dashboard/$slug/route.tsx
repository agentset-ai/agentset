import LayoutLoader from "@/components/layout/layout-loader";
import { ensureOrganization } from "@/features/organizations/hooks";
import { createFileRoute } from "@tanstack/react-router";

/**
 * An organization's pages: they render with its organization
 * (`useOrganization()`) already in the query cache; one the user cannot
 * open is their not-found (DashboardPageWrapper). Until then the dashboard
 * frame shows the loader of Next's `(dashboard)/loading.tsx`.
 */
export const Route = createFileRoute("/_dashboard/$slug")({
  loader: async ({ context, params }) => {
    await ensureOrganization(context.queryClient, params.slug);
  },
  pendingComponent: () => <LayoutLoader />,
});
