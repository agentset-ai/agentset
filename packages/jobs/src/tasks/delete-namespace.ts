import { schemaTask } from "@trigger.dev/sdk";
import { eq } from "drizzle-orm";

import {
  namespace as namespaceTable,
  namespaceWebhook as namespaceWebhookTable,
  updateOrThrow,
  whereOf,
} from "@agentset/db/drizzle";
import { deleteAsset } from "@agentset/storage";
import { env } from "@agentset/storage/env";
import { chunkArray } from "@agentset/utils";

import { updateOrganizationCounters } from "../counters";
import { getDrizzle } from "../db";
import { sanitizeRunErrors } from "../errors";
import {
  DELETE_NAMESPACE_JOB_ID,
  deleteNamespaceBodySchema,
  triggerRegionOptions,
} from "../schema";
import { deleteIngestJob } from "./delete-ingest-job";

const BATCH_SIZE = 30;

export const deleteNamespace = schemaTask({
  id: DELETE_NAMESPACE_JOB_ID,
  maxDuration: 1800, // 30 minutes
  queue: {
    concurrencyLimit: 50,
  },
  schema: deleteNamespaceBodySchema,
  run: sanitizeRunErrors(async ({ namespaceId }) => {
    const db = getDrizzle();

    // Get namespace data
    const namespace = await db.query.namespace.findFirst({
      where: whereOf({ id: namespaceId }),
      columns: {
        id: true,
        organizationId: true,
      },
      with: {
        hosting: {
          columns: {
            id: true,
            logo: true,
            ogImage: true,
          },
        },
      },
    });

    if (!namespace) {
      return {
        namespaceId,
        deleted: false,
        reason: "Namespace not found",
      };
    }

    // Delete webhook links to prevent webhook events during cleanup
    // a port of deleteMany: the namespace may have no webhook links
    // ast-grep-ignore: drizzle-r8-returning
    await db
      .delete(namespaceWebhookTable)
      .where(eq(namespaceWebhookTable.namespaceId, namespace.id));

    // Get all ingest jobs for this namespace
    const ingestJobs = await db.query.ingestJob.findMany({
      where: whereOf({ namespaceId: namespace.id }),
      columns: { id: true },
    });

    // Trigger ingest job deletion tasks (parent-child pattern)
    if (ingestJobs.length > 0) {
      const batches = chunkArray(ingestJobs, BATCH_SIZE);

      for (const batch of batches) {
        await deleteIngestJob.batchTriggerAndWait(
          batch.map((job) => ({
            payload: {
              jobId: job.id,
              skipWebhooks: true,
            },
            options: {
              tags: [`job_${job.id}`],
              ...triggerRegionOptions,
            },
          })),
        );
      }
    }

    // Delete hosting logo if it exists
    if (namespace.hosting?.logo) {
      await deleteAsset(
        namespace.hosting.logo.replace(`${env.ASSETS_S3_URL}/`, ""),
      );
    }

    // Delete og image if it exists
    if (namespace.hosting?.ogImage) {
      await deleteAsset(
        namespace.hosting.ogImage.replace(`${env.ASSETS_S3_URL}/`, ""),
      );
    }

    // Delete the namespace directly
    await db.transaction(async (tx) => {
      await updateOrThrow(
        tx
          .delete(namespaceTable)
          .where(eq(namespaceTable.id, namespace.id))
          .returning({ id: namespaceTable.id }),
        "Namespace not found",
      );
      await updateOrganizationCounters(tx, namespace.organizationId, {
        totalNamespaces: -1,
      });
    });

    return {
      namespaceId: namespace.id,
      deleted: true,
    };
  }),
});
