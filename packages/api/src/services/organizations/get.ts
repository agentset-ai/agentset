import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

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
  (await drizzleDb.query.organization.findFirst({
    where: whereOf({ id: organizationId, members: { userId } }),
    with: {
      members: {
        where: whereOf({ userId }),
        limit: 1,
        columns: { id: true, role: true },
      },
    },
  })) ?? null;
