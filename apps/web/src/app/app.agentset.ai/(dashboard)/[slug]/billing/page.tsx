import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import PaymentMethods from "@/features/billing/components/payment-methods";
import PlanUsage from "@/features/billing/components/usage";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata("billing");

export default function BillingSettingsPage() {
  return (
    <DashboardPageWrapper title="Billing">
      <PlanUsage />
      <PaymentMethods />
    </DashboardPageWrapper>
  );
}
