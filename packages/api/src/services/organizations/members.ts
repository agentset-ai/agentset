import { whereOf } from "@agentset/db";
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
    db.query.member.findMany({
      where: whereOf({ organizationId }),
      with: { user: { columns: { name: true, email: true, image: true } } },
      orderBy: { createdAt: "asc" },
    }),
    db.query.invitation.findMany({
      where: whereOf({ organizationId, status: "pending" }),
    }),
  ]);
  return { members, invitations };
};
