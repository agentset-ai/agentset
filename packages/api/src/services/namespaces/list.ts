import type { Namespace } from "@agentset/db";
import { db } from "@agentset/db/client";

/** Every namespace of the organization, oldest first, any status. */
export const listNamespaces = ({
  organizationId,
}: {
  organizationId: string;
}): Promise<Namespace[]> =>
  db.namespace.findMany({
    where: { organizationId },
    orderBy: { createdAt: "asc" },
  });
