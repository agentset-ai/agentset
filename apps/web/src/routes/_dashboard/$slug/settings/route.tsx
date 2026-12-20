import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import { createFileRoute, Outlet } from "@tanstack/react-router";

/** The organization settings' frame. */
export const Route = createFileRoute("/_dashboard/$slug/settings")({
  component: () => (
    <DashboardPageWrapper title="Settings">
      <Outlet />
    </DashboardPageWrapper>
  ),
});
