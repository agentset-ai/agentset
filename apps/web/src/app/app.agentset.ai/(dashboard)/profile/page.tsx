import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import PageClient from "@/features/profile/components/profile-page";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata("profile");

export default function ProfilePage() {
  return (
    <DashboardPageWrapper title="Profile" requireOrg={false}>
      <PageClient />
    </DashboardPageWrapper>
  );
}
