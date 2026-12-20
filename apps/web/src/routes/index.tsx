import LayoutLoader from "@/components/layout/layout-loader";
import { enterApp } from "@/lib/start/app-entry.functions";
import { createFileRoute } from "@tanstack/react-router";

/**
 * `/` (F3) goes to the user's organization, `/create-organization` or
 * `/login`: page loads get it from the request middleware (A3), client
 * navigations (a sign-out's `router.replace("/")`, N2) from the server.
 */
export const Route = createFileRoute("/")({
  beforeLoad: ({ context }) => enterApp(context.queryClient, "/"),
  component: () => <LayoutLoader />,
});
