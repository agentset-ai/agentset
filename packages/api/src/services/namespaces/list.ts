import type { Namespace } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
import { NamespaceStatus } from "@agentset/db/enums";

/** The organization's ACTIVE namespaces, oldest first (B-5: no DELETING). */
export const listNamespaces = ({
  organizationId,
}: {
  organizationId: string;
}): Promise<Namespace[]> =>
  drizzleDb.query.namespace.findMany({
    where: whereOf({ organizationId, status: NamespaceStatus.ACTIVE }),
    orderBy: { createdAt: "asc" },
  });

/** The dashboard's list: ACTIVE namespaces, newest first (RT-C1). */
export const listDashboardNamespaces = ({
  organizationId,
}: {
  organizationId: string;
}): Promise<Namespace[]> =>
  drizzleDb.query.namespace.findMany({
    where: whereOf({ organizationId, status: NamespaceStatus.ACTIVE }),
    orderBy: { createdAt: "desc" },
  });
