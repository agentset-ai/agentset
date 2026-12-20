import { whereOf } from "@agentset/db";
import { db } from "@agentset/db/client";

/**
 * The newest organization the user is a member of (any status), or
 * undefined: a new session starts with it active (better-auth's
 * `session.create.before`, apps/web/src/lib/auth.ts).
 */
export const getNewestOrganizationId = async (userId: string) => {
  const organization = await db.query.organization.findFirst({
    where: whereOf({ members: { userId } }),
    columns: { id: true },
    orderBy: { createdAt: "desc" },
  });
  return organization?.id;
};
