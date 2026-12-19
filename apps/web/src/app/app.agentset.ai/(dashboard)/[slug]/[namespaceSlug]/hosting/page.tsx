import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import HostingPageClient from "@/features/hosting/components/hosting-page";

export default function HostingPage() {
  return (
    <DashboardPageWrapper title="Hosting" requireNamespace className="py-0">
      <HostingPageClient />
    </DashboardPageWrapper>
  );
}
