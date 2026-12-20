import type { Namespace } from "@agentset/db/types";
import { whereOf } from "@agentset/db";
import { db } from "@agentset/db/client";
import { NamespaceStatus } from "@agentset/db/enums";

/** The organization's ACTIVE namespaces, oldest first (B-5: no DELETING). */
export const listNamespaces = ({
  organizationId,
}: {
  organizationId: string;
}): Promise<Namespace[]> =>
  db.query.namespace.findMany({
    where: whereOf({ organizationId, status: NamespaceStatus.ACTIVE }),
    orderBy: { createdAt: "asc" },
  });

/** The dashboard's list: ACTIVE namespaces, newest first (RT-C1). */
export const listDashboardNamespaces = ({
  organizationId,
}: {
  organizationId: string;
}): Promise<Namespace[]> =>
  db.query.namespace.findMany({
    where: whereOf({ organizationId, status: NamespaceStatus.ACTIVE }),
    orderBy: { createdAt: "desc" },
  });
