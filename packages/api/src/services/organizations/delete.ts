import { revalidateTag } from "next/cache";

import { OrganizationStatus } from "@agentset/db";
import { db } from "@agentset/db/client";
import { triggerDeleteOrganization } from "@agentset/jobs";
import { cancelSubscription } from "@agentset/stripe";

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
  for (const { key } of apiKeys) {
    revalidateTag(`apiKey:${key}`, { expire: 0 });
  }

  if (org.stripeId) {
    await cancelSubscription(org.stripeId);
  }

  await triggerDeleteOrganization({
    organizationId,
  });
}
