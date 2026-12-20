import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import PageClient from "@/features/profile/components/security-page";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata("profileSecurity");

export default function SecurityPage() {
  return (
    <DashboardPageWrapper title="Security" requireOrg={false}>
      <PageClient />
    </DashboardPageWrapper>
  );
}
