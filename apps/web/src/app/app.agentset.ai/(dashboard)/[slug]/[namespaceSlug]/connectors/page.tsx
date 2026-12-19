import DashboardPageWrapper from "@/components/dashboard-page-wrapper";

import EmptyState from "./empty-state";

export default function ConnectorsPage() {
  return (
    <DashboardPageWrapper title="Connectors" requireNamespace>
      <EmptyState />
    </DashboardPageWrapper>
  );
}
