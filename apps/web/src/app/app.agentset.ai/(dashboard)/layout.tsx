import { DashboardLayout } from "@/components/layout/dashboard-layout";

export const dynamic = "force-static";

export default function OrganizationLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <DashboardLayout>{children}</DashboardLayout>;
}
