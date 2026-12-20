import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import DashboardPage from "@/features/namespaces/components/namespaces-page";
import { createFileRoute } from "@tanstack/react-router";

/** An organization's home: its namespaces. */
export const Route = createFileRoute("/_dashboard/$slug/")({
  component: () => (
    <DashboardPageWrapper title="Dashboard">
      <DashboardPage />
    </DashboardPageWrapper>
  ),
});
