import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import ChunkExplorerPageClient from "@/features/playground/components/search-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_dashboard/$slug/$namespaceSlug/playground/search",
)({
  component: () => (
    <DashboardPageWrapper title="Search" requireNamespace>
      <ChunkExplorerPageClient />
    </DashboardPageWrapper>
  ),
});
