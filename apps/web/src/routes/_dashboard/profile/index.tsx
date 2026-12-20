import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import ProfilePage from "@/features/profile/components/profile-page";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

/** The user's own profile: outside any organization. */
export const Route = createFileRoute("/_dashboard/profile/")({
  head: () => pageHead("profile"),
  component: () => (
    <DashboardPageWrapper title="Profile" requireOrg={false}>
      <ProfilePage />
    </DashboardPageWrapper>
  ),
});
