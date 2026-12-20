import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import SecurityPage from "@/features/profile/components/security-page";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

/** The user's sessions: outside any organization. */
export const Route = createFileRoute("/_dashboard/profile/security")({
  head: () => pageHead("profileSecurity"),
  component: () => (
    <DashboardPageWrapper title="Security" requireOrg={false}>
      <SecurityPage />
    </DashboardPageWrapper>
  ),
});
