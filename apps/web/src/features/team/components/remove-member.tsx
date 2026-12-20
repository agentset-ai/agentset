import { useOrganizationMembersCache } from "@/features/organizations/hooks";
import { useOrganization } from "@/hooks/use-organization";
import { logEvent } from "@/lib/analytics";
import { authClient } from "@/lib/auth-client";
import { useRouter } from "@/lib/navigation";
import { useMutation } from "@tanstack/react-query";
import { toast } from "sonner";

import { Button } from "@agentset/ui/button";

export const RemoveMemberButton = ({
  memberId,
  currentMemberId,
}: {
  memberId: string;
  currentMemberId?: string;
}) => {
  const { id } = useOrganization();
  const router = useRouter();
  const isCurrentMember = currentMemberId === memberId;
  const membersCache = useOrganizationMembersCache(id);

  const { mutateAsync: removeMember, isPending: isRemoving } = useMutation({
    mutationFn: async () => {
      return authClient.organization.removeMember({
        memberIdOrEmail: memberId,
        organizationId: id,
        fetchOptions: { throw: true },
      });
    },
    onSuccess: () => {
      membersCache.update((old) => ({
        ...old,
        members: old.members.filter((m) => m.id !== memberId),
      }));
      void membersCache.invalidate();

      toast.success("Member removed successfully");

      if (isCurrentMember) {
        router.push("/");
      }
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });

  const handleRemoveMember = async () => {
    logEvent("team_remove_member", {
      organizationId: id,
      memberId,
      isCurrentMember,
    });
    await removeMember();
  };

  return (
    <Button
      size="sm"
      variant="destructive"
      isLoading={isRemoving}
      onClick={handleRemoveMember}
    >
      {isCurrentMember ? "Leave" : "Remove"}
    </Button>
  );
};
