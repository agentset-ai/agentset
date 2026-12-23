import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

/**
 * The newest organization the user is a member of (any status), or
 * undefined: a new session starts with it active (better-auth's
 * `session.create.before`, apps/web/src/lib/auth.ts).
 */
export const getNewestOrganizationId = async (userId: string) => {
  const organization = await drizzleDb.query.organization.findFirst({
    where: whereOf({ members: { userId } }),
    columns: { id: true },
    orderBy: { createdAt: "desc" },
  });
  return organization?.id;
};
