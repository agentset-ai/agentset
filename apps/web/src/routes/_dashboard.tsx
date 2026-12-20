import { DashboardLayout } from "@/components/layout/dashboard-layout";
import LayoutLoader from "@/components/layout/layout-loader";
import { enterDashboard } from "@/lib/start/app-entry.functions";
import { createFileRoute, Outlet } from "@tanstack/react-router";

/**
 * The dashboard's pages (F-2): rendered in the browser only, its data from
 * the RPC route. Every navigation into it needs a session (N2): page loads
 * a session cookie (the request middleware, A1), then the server's check.
 */
export const Route = createFileRoute("/_dashboard")({
  ssr: false,
  beforeLoad: ({ context }) => enterDashboard(context.queryClient),
  pendingComponent: () => <LayoutLoader />,
  component: () => (
    <DashboardLayout>
      <Outlet />
    </DashboardLayout>
  ),
});
