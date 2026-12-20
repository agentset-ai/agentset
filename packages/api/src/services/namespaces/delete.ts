import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  namespace as namespaceTable,
  updateOrThrow,
} from "@agentset/db/drizzle";
import { NamespaceStatus } from "@agentset/db/enums";
import { triggerDeleteNamespace } from "@agentset/jobs";

import { expireNamespaceCache } from "./cache";

/**
 * Marks the namespace DELETING and queues its deletion; returns the updated
 * row. A missing namespace → 404 (NotFoundError).
 */
export const deleteNamespace = async ({
  namespaceId,
}: {
  namespaceId: string;
}) => {
  const namespace = await updateOrThrow(
    drizzleDb
      .update(namespaceTable)
      .set({ status: NamespaceStatus.DELETING })
      .where(eq(namespaceTable.id, namespaceId))
      .returning(),
    "Namespace not found",
  );

  // K9: API keys can't reach the namespace from the next request on
  await expireNamespaceCache({
    namespaceId,
    organizationId: namespace.organizationId,
  });

  await triggerDeleteNamespace({
    namespaceId,
  });

  return namespace;
};
