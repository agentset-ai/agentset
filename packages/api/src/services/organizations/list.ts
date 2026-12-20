import { db } from "@agentset/db/client";
import { NamespaceStatus, OrganizationStatus } from "@agentset/db/enums";

/**
 * The user's ACTIVE organizations, oldest first, each with its ACTIVE
 * namespaces (the org switcher).
 */
export const listUserOrganizations = async ({ userId }: { userId: string }) =>
  await db.organization.findMany({
    where: {
      members: { some: { userId } },
      status: OrganizationStatus.ACTIVE,
    },
    select: {
      id: true,
      name: true,
      slug: true,
      plan: true,
      logo: true,
      namespaces: {
        where: { status: NamespaceStatus.ACTIVE },
        select: { id: true, name: true, slug: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });
