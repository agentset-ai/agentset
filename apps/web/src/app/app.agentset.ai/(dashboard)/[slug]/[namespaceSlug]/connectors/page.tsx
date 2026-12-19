import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import EmptyState from "@/features/connectors/components/empty-state";

export default function ConnectorsPage() {
  return (
    <DashboardPageWrapper title="Connectors" requireNamespace>
      <EmptyState />
    </DashboardPageWrapper>
  );
}
