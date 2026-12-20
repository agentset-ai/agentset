import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import OrganizationBillingUpgradePageClient from "@/features/billing/components/upgrade/upgrade-page";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_dashboard/$slug/billing/upgrade")({
  component: () => (
    <DashboardPageWrapper title="Billing - Upgrade">
      <OrganizationBillingUpgradePageClient />
    </DashboardPageWrapper>
  ),
});
