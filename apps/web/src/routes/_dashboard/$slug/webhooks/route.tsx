import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import { createFileRoute, Outlet } from "@tanstack/react-router";

/** The webhooks pages' frame. */
export const Route = createFileRoute("/_dashboard/$slug/webhooks")({
  component: () => (
    <DashboardPageWrapper title="Webhooks">
      <Outlet />
    </DashboardPageWrapper>
  ),
});
