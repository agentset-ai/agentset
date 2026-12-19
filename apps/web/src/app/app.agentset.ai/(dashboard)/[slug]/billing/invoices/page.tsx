import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import OrganizationInvoicesClient from "@/features/billing/components/invoices-page";

export default function OrganizationInvoices() {
  return (
    <DashboardPageWrapper title="Billing - Invoices">
      <OrganizationInvoicesClient />
    </DashboardPageWrapper>
  );
}
