import { useOrganizationMembersCache } from "@/features/organizations/hooks";
import { useOrganization } from "@/hooks/use-organization";
import { logEvent } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@agentset/ui/button";

export const RevokeInvitationButton = ({
  invitationId,
}: {
  invitationId: string;
}) => {
  const { id } = useOrganization();
  const membersCache = useOrganizationMembersCache(id);

  const { mutateAsync: revokeInvitation, isPending: isRevoking } = useMutation({
    mutationFn: async () => {
      return authClient.organization.cancelInvitation({
        invitationId,
        fetchOptions: { throw: true },
      });
    },
    onSuccess: (data) => {
      membersCache.update((old) => ({
        ...old,
        invitations: old.invitations.filter((inv) => inv.id !== data.id),
      }));
      void membersCache.invalidate();
      toast.success("Invitation revoked successfully");
    },
  });

  const handleRevokeInvitation = async () => {
    logEvent("team_revoke_invitation", {
      organizationId: id,
      invitationId,
    });
    await revokeInvitation();
  };

  return (
    <Button
      size="sm"
      variant="destructive"
      isLoading={isRevoking}
      onClick={handleRevokeInvitation}
    >
      Revoke
    </Button>
  );
};
