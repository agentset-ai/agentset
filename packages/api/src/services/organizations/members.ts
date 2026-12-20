import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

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
    drizzleDb.query.member.findMany({
      where: whereOf({ organizationId }),
      with: { user: { columns: { name: true, email: true, image: true } } },
      orderBy: { createdAt: "asc" },
    }),
    drizzleDb.query.invitation.findMany({
      where: whereOf({ organizationId, status: "pending" }),
    }),
  ]);
  return { members, invitations };
};
