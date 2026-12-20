import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import HostingPageClient from "@/features/hosting/components/hosting-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute(
  "/_dashboard/$slug/$namespaceSlug/hosting",
)({
  component: () => (
    <DashboardPageWrapper title="Hosting" requireNamespace className="py-0">
      <HostingPageClient />
    </DashboardPageWrapper>
  ),
});
