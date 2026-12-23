import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  organizationApiKey as organizationApiKeyTable,
  organization as organizationTable,
  updateOrThrow,
  whereOf,
} from "@agentset/db/drizzle";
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
    await drizzleDb.query.organizationApiKey.findMany({
      where: whereOf({ organizationId }),
      columns: { key: true },
    })
  ).map(({ key }) => key);
  if (!(await expireOrganizationCache(organizationId, { apiKeys }))) {
    throw new Error("Failed to expire the organization's cache");
  }

  const org = await updateOrThrow(
    drizzleDb
      .update(organizationTable)
      .set({ status: OrganizationStatus.DELETING })
      .where(eq(organizationTable.id, organizationId))
      .returning({
        id: organizationTable.id,
        stripeId: organizationTable.stripeId,
      }),
    "Organization not found",
  );

  // a port of deleteMany: the organization's keys only, none is fine
  // ast-grep-ignore: drizzle-r8-returning
  await drizzleDb
    .delete(organizationApiKeyTable)
    .where(eq(organizationApiKeyTable.organizationId, organizationId));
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
  const org = await drizzleDb.query.organization.findFirst({
    where: whereOf({ id: organizationId }),
    columns: { status: true },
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
