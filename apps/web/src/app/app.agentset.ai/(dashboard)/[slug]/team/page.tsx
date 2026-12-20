import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import InviteMemberDialog from "@/features/team/components/invite-dialog";
import TeamSettingsPage from "@/features/team/components/team-page";
import { constructMetadata } from "@/lib/metadata";

import { Separator } from "@agentset/ui/separator";

export const metadata = constructMetadata({ title: "Team" });

export default function TeamSettingsPageServer() {
  return (
    <DashboardPageWrapper title="Team">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-xl font-medium">Team Members</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Invite your team members to collaborate.
          </p>
        </div>

        <InviteMemberDialog />
      </div>

      <Separator className="my-4" />

      <TeamSettingsPage />
    </DashboardPageWrapper>
  );
}
