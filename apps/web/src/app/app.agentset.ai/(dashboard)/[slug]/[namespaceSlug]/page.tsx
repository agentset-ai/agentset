import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import NamespacePageClient from "@/features/namespaces/components/namespace-page";

export default function NamespacePage() {
  return (
    <DashboardPageWrapper title="Dashboard" requireNamespace>
      <NamespacePageClient />
    </DashboardPageWrapper>
  );
}
