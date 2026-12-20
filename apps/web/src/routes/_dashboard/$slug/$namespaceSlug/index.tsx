import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import NamespacePageClient from "@/features/namespaces/components/namespace-page";
import { createFileRoute } from "@tanstack/react-router";

/** A namespace's home. */
export const Route = createFileRoute("/_dashboard/$slug/$namespaceSlug/")({
  component: () => (
    <DashboardPageWrapper title="Dashboard" requireNamespace>
      <NamespacePageClient />
    </DashboardPageWrapper>
  ),
});
