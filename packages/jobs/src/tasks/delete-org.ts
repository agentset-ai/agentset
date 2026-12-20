import { schemaTask } from "@trigger.dev/sdk";
import { eq } from "drizzle-orm";

import {
  organization as organizationTable,
  updateOrThrow,
  webhook as webhookTable,
  whereOf,
} from "@agentset/db/drizzle";
import { chunkArray } from "@agentset/utils";
import { webhookCache } from "@agentset/webhooks/server";

import { getDrizzle } from "../db";
import { sanitizeRunErrors } from "../errors";
import {
  DELETE_ORGANIZATION_JOB_ID,
  deleteOrganizationBodySchema,
  triggerRegionOptions,
} from "../schema";
import { deleteNamespace } from "./delete-namespace";

const BATCH_SIZE = 30;

export const deleteOrganization = schemaTask({
  id: DELETE_ORGANIZATION_JOB_ID,
  maxDuration: 1800, // 30 minutes
  queue: {
    concurrencyLimit: 50,
  },
  schema: deleteOrganizationBodySchema,
  run: sanitizeRunErrors(async ({ organizationId }) => {
    const db = getDrizzle();

    const organization = await db.query.organization.findFirst({
      where: whereOf({ id: organizationId }),
      columns: {
        id: true,
      },
    });

    if (!organization) {
      return {
        organizationId,
        deleted: false,
        reason: "Organization not found",
      };
    }

    // Delete webhooks first to prevent webhook events during cleanup
    // a port of deleteMany: the organization may have no webhooks
    // ast-grep-ignore: drizzle-r8-returning
    await db
      .delete(webhookTable)
      .where(eq(webhookTable.organizationId, organizationId));

    // Invalidate webhook cache
    await webhookCache.invalidateOrg(organizationId);

    // Get all namespaces for this organization
    const namespaces = await db.query.namespace.findMany({
      where: whereOf({ organizationId }),
      columns: { id: true },
    });

    // Trigger namespace deletion tasks (parent-child pattern)
    if (namespaces.length > 0) {
      const batches = chunkArray(namespaces, BATCH_SIZE);

      for (const batch of batches) {
        await deleteNamespace.batchTriggerAndWait(
          batch.map((namespace) => ({
            payload: {
              namespaceId: namespace.id,
            },
            options: {
              tags: [`ns_${namespace.id}`],
              ...triggerRegionOptions,
            },
          })),
        );
      }
    }

    // Delete the organization directly
    await updateOrThrow(
      db
        .delete(organizationTable)
        .where(eq(organizationTable.id, organization.id))
        .returning({ id: organizationTable.id }),
      "Organization not found",
    );

    return {
      organizationId: organization.id,
      deleted: true,
    };
  }),
});
