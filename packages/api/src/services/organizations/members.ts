import { db } from "@agentset/db/client";

/**
 * The organization's members (oldest first, with their name, email and
 * image) and its pending invitations (the team page).
 */
export const listMembersAndInvitations = async ({
  organizationId,
}: {
  organizationId: string;
}) => {
  const [members, invitations] = await Promise.all([
    db.member.findMany({
      where: { organizationId },
      include: { user: { select: { name: true, email: true, image: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.invitation.findMany({ where: { organizationId, status: "pending" } }),
  ]);
  return { members, invitations };
};
