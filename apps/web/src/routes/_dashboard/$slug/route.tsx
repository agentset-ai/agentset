import { ensureOrganization } from "@/features/organizations/hooks";
import { createFileRoute } from "@tanstack/react-router";

/**
 * An organization's pages: they render with its organization
 * (`useOrganization()`) already in the query cache; one the user cannot
 * open is their not-found (DashboardPageWrapper).
 */
export const Route = createFileRoute("/_dashboard/$slug")({
  loader: async ({ context, params }) => {
    await ensureOrganization(context.queryClient, params.slug);
  },
});
