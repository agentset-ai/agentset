import type { Namespace } from "@agentset/db/types";
import { db } from "@agentset/db/client";
import { NamespaceStatus } from "@agentset/db/enums";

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

/** The dashboard's list: ACTIVE namespaces, newest first (RT-C1). */
export const listDashboardNamespaces = ({
  organizationId,
}: {
  organizationId: string;
}): Promise<Namespace[]> =>
  db.namespace.findMany({
    where: { organizationId, status: NamespaceStatus.ACTIVE },
    orderBy: { createdAt: "desc" },
  });
