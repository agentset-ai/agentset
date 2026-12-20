import DashboardPageWrapper from "@/components/dashboard-page-wrapper";
import {
  ensureOrganization,
  prefetchOrganizationMembers,
} from "@/features/organizations/hooks";
import InviteMemberDialog from "@/features/team/components/invite-dialog";
import TeamSettingsPage from "@/features/team/components/team-page";
import { pageHead } from "@/lib/seo";
import { createFileRoute } from "@tanstack/react-router";

import { Separator } from "@agentset/ui/separator";

export const Route = createFileRoute("/_dashboard/$slug/team")({
  loader: async ({ context: { queryClient }, params }) => {
    const organization = await ensureOrganization(queryClient, params.slug);
    if (organization) {
      void prefetchOrganizationMembers(queryClient, organization.id);
    }
  },
  head: () => pageHead("team"),
  component: TeamRoute,
});

function TeamRoute() {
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
