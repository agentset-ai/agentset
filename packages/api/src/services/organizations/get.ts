import { db } from "@agentset/db/client";

/**
 * The organization with the user's own membership (`members`: theirs only);
 * null when the user is not a member.
 */
export const getOrganizationForMember = async ({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) =>
  await db.organization.findFirst({
    where: { id: organizationId, members: { some: { userId } } },
    include: {
      members: { where: { userId }, take: 1, select: { id: true, role: true } },
    },
  });
