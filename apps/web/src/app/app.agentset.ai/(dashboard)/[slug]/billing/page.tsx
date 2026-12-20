import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import PaymentMethods from "@/features/billing/components/payment-methods";
import PlanUsage from "@/features/billing/components/usage";
import { constructMetadata } from "@/lib/metadata";

export const metadata = constructMetadata({ title: "Billing" });

export default function BillingSettingsPage() {
  return (
    <DashboardPageWrapper title="Billing">
      <PlanUsage />
      <PaymentMethods />
    </DashboardPageWrapper>
  );
}
