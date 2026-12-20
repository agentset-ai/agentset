import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
import { NamespaceStatus, OrganizationStatus } from "@agentset/db/enums";

/**
 * The user's ACTIVE organizations, oldest first, each with its ACTIVE
 * namespaces (the org switcher).
 */
export const listUserOrganizations = async ({ userId }: { userId: string }) =>
  await drizzleDb.query.organization.findMany({
    where: whereOf({
      members: { userId },
      status: OrganizationStatus.ACTIVE,
    }),
    columns: { id: true, name: true, slug: true, plan: true, logo: true },
    with: {
      namespaces: {
        where: whereOf({ status: NamespaceStatus.ACTIVE }),
        columns: { id: true, name: true, slug: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });
