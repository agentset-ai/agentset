import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import DashboardPage from "@/features/namespaces/components/namespaces-page";

export default function NamespacesPage() {
  return (
    <DashboardPageWrapper title="Dashboard">
      <DashboardPage />
    </DashboardPageWrapper>
  );
}
