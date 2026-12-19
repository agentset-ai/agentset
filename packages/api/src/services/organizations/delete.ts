import { OrganizationStatus } from "@agentset/db";
import { db } from "@agentset/db/client";
import { triggerDeleteOrganization } from "@agentset/jobs";
import { cancelSubscription } from "@agentset/stripe";

import { expireOrganizationCache } from "./cache";

export async function deleteOrganization({
  organizationId,
}: {
  organizationId: string;
}) {
  const org = await db.organization.update({
    where: {
      id: organizationId,
    },
    data: {
      status: OrganizationStatus.DELETING,
    },
    select: {
      id: true,
      stripeId: true,
      namespaces: {
        select: {
          id: true,
        },
      },
    },
  });

  // API keys stop working now rather than when the deletion job finishes
  const apiKeys = await db.organizationApiKey.findMany({
    where: { organizationId },
    select: { key: true },
  });
  await db.organizationApiKey.deleteMany({ where: { organizationId } });
  await expireOrganizationCache(organizationId, {
    apiKeys: apiKeys.map(({ key }) => key),
  });

  if (org.stripeId) {
    await cancelSubscription(org.stripeId);
  }

  await triggerDeleteOrganization({
    organizationId,
  });
}
