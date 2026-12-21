import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import OrganizationInvoicesClient from "@/features/billing/components/invoices-page";
import { prefetchInvoices } from "@/features/billing/hooks";
import { ensureOrganization } from "@/features/organizations/hooks";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_dashboard/$slug/billing/invoices")({
  loader: async ({ context: { queryClient }, params }) => {
    const organization = await ensureOrganization(queryClient, params.slug);
    if (organization) void prefetchInvoices(queryClient, organization);
  },
  component: () => (
    <DashboardPageWrapper title="Billing - Invoices">
      <OrganizationInvoicesClient />
    </DashboardPageWrapper>
  ),
});
