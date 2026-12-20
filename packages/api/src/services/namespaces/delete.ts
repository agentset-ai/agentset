import { db } from "@agentset/db/client";
import { NamespaceStatus } from "@agentset/db/enums";
import { triggerDeleteNamespace } from "@agentset/jobs";

import { expireNamespaceCache } from "./cache";

/** Marks the namespace DELETING and queues its deletion; returns the updated row. */
export const deleteNamespace = async ({
  namespaceId,
}: {
  namespaceId: string;
}) => {
  const namespace = await db.namespace.update({
    where: { id: namespaceId },
    data: { status: NamespaceStatus.DELETING },
  });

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
