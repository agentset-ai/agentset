import { db } from "@agentset/db/client";
import { OrganizationStatus } from "@agentset/db/enums";
import { triggerDeleteOrganization } from "@agentset/jobs";
import { cancelSubscription } from "@agentset/stripe";

import { AgentsetApiError } from "../../errors";
import { expireOrganizationCache } from "./cache";

export async function deleteOrganization({
  organizationId,
}: {
  organizationId: string;
}) {
  // API keys stop working now rather than when the deletion job finishes.
  // Their cache entries go first: if Redis doesn't take that, nothing has
  // changed and the deletion can be retried.
  const apiKeys = (
    await db.organizationApiKey.findMany({
      where: { organizationId },
      select: { key: true },
    })
  ).map(({ key }) => key);
  if (!(await expireOrganizationCache(organizationId, { apiKeys }))) {
    throw new Error("Failed to expire the organization's cache");
  }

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

  await db.organizationApiKey.deleteMany({ where: { organizationId } });
  // again for entries stored in between (a failure is logged by the cache)
  await expireOrganizationCache(organizationId, { apiKeys });

  if (org.stripeId) {
    await cancelSubscription(org.stripeId);
  }

  await triggerDeleteOrganization({
    organizationId,
  });
}

/** The dashboard's delete: once (400 while a deletion runs). */
export async function startOrganizationDeletion({
  organizationId,
}: {
  organizationId: string;
}) {
  const org = await db.organization.findUnique({
    where: { id: organizationId },
    select: { status: true },
  });
  if (!org) {
    throw new AgentsetApiError({
      code: "not_found",
      message: "Organization not found",
    });
  }
  if (org.status === OrganizationStatus.DELETING) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Organization is already being deleted",
    });
  }
  await deleteOrganization({ organizationId });
}
