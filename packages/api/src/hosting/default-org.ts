import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
import { logError } from "@agentset/utils";

/**
 * F3: the slug of the organization a signed-in user lands on: the session's
 * active organization while they are still a member of it, else any
 * organization they belong to, else null. A lookup that fails gives null.
 */
export const getDefaultOrganizationSlug = async ({
  userId,
  activeOrganizationId,
}: {
  userId: string;
  activeOrganizationId: string | null;
}) => {
  const findMemberOrganization = (organizationId?: string) =>
    drizzleDb.query.organization.findFirst({
      where: whereOf({
        ...(organizationId ? { id: organizationId } : {}),
        members: { userId },
      }),
      columns: { slug: true },
    });

  try {
    const organization =
      (activeOrganizationId
        ? await findMemberOrganization(activeOrganizationId)
        : null) ?? (await findMemberOrganization());

    return organization?.slug ?? null;
  } catch (error) {
    logError("Failed to load the default organization", error);
    return null;
  }
};
