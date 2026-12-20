import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import EmptyState from "@/features/connectors/components/empty-state";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_dashboard/$slug/$namespaceSlug/connectors",
)({
  component: () => (
    <DashboardPageWrapper title="Connectors" requireNamespace>
      <EmptyState />
    </DashboardPageWrapper>
  ),
});
