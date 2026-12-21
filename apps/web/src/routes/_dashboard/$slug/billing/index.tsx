import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import PaymentMethods from "@/features/billing/components/payment-methods";
import PlanUsage from "@/features/billing/components/usage";
import { prefetchPaymentMethods } from "@/features/billing/hooks";
import { ensureOrganization } from "@/features/organizations/hooks";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_dashboard/$slug/billing/")({
  loader: async ({ context: { queryClient }, params }) => {
    const organization = await ensureOrganization(queryClient, params.slug);
    if (organization) void prefetchPaymentMethods(queryClient, organization);
  },
  head: () => pageHead("billing"),
  component: BillingRoute,
});

function BillingRoute() {
  return (
    <DashboardPageWrapper title="Billing">
      <PlanUsage />
      <PaymentMethods />
    </DashboardPageWrapper>
  );
}
