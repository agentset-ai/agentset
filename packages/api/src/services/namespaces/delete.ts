import { NamespaceStatus } from "@agentset/db";
import { db } from "@agentset/db/client";
import { triggerDeleteNamespace } from "@agentset/jobs";

import { expireNamespaceCache } from "./cache";

export const deleteNamespace = async ({
  namespaceId,
}: {
  namespaceId: string;
}) => {
  const { organizationId } = await db.namespace.update({
    where: { id: namespaceId },
    data: { status: NamespaceStatus.DELETING },
    select: { organizationId: true },
  });

  // K9: API keys can't reach the namespace from the next request on
  await expireNamespaceCache({ namespaceId, organizationId });

  await triggerDeleteNamespace({
    namespaceId,
  });
};
