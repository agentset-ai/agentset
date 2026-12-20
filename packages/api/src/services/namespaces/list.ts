import type { Namespace } from "@agentset/db";
import { NamespaceStatus } from "@agentset/db";
import { db } from "@agentset/db/client";

/** The organization's ACTIVE namespaces, oldest first (B-5: no DELETING). */
export const listNamespaces = ({
  organizationId,
}: {
  organizationId: string;
}): Promise<Namespace[]> =>
  db.namespace.findMany({
    where: { organizationId, status: NamespaceStatus.ACTIVE },
    orderBy: { createdAt: "asc" },
  });
