import { schemaTask } from "@trigger.dev/sdk";

import { DocumentStatus, IngestJobStatus } from "@agentset/db/enums";
import { chunkArray } from "@agentset/utils";

import { getDb } from "../db";
import { sanitizeRunErrors } from "../errors";
import {
  DELETE_INGEST_JOB_ID,
  deleteIngestJobBodySchema,
  triggerRegionOptions,
} from "../schema";
import { emitIngestJobWebhook } from "../webhook";
import { deleteDocument } from "./delete-document";

const BATCH_SIZE = 30;

export const deleteIngestJob = schemaTask({
  id: DELETE_INGEST_JOB_ID,
  maxDuration: 60 * 30, // 30 minutes
  queue: {
    concurrencyLimit: 50,
  },
  schema: deleteIngestJobBodySchema,
  run: sanitizeRunErrors(async ({ jobId, skipWebhooks }) => {
    const db = getDb();

    // Get ingest job data
    const ingestJob = await db.ingestJob.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        name: true,
        tenantId: true,
        payload: true,
        namespaceId: true,
        status: true,
        error: true,
        createdAt: true,
        updatedAt: true,
        namespace: {
          select: {
            organizationId: true,
          },
        },
      },
    });

    if (!ingestJob) {
      return {
        jobId,
        deleted: false,
        reason: "Ingest job not found",
      };
    }

    // Update status to deleting
    await db.ingestJob.update({
      where: { id: ingestJob.id },
      data: {
        status: IngestJobStatus.DELETING,
      },
      select: { id: true },
    });

    // Cancel any running workflows for this ingest job
    // Note: In Trigger.dev, we can't directly cancel runs like in Upstash,
    // but we can track this for monitoring purposes
    // TODO: cancel document workflows
    // TODO: cancel ingest job workflow

    // Get all documents for this ingest job
    const documents = await db.document.findMany({
      where: { ingestJobId: ingestJob.id },
      select: { id: true },
    });

    let deletedDocuments = 0;
    let deletedPages = 0;

    // Trigger document deletion tasks (parent-child pattern)
    if (documents.length > 0) {
      // Update document statuses to deleting
      await db.document.updateMany({
        where: { id: { in: documents.map((d) => d.id) } },
        data: { status: DocumentStatus.DELETING },
      });

      // Trigger delete document tasks in batches
      const batches = chunkArray(documents, BATCH_SIZE);

      for (const batch of batches) {
        const results = await deleteDocument.batchTriggerAndWait(
          batch.map((document) => ({
            payload: {
              documentId: document.id,
              skipWebhooks,
            },
            options: {
              tags: [`doc_${document.id}`],
              ...triggerRegionOptions,
            },
          })),
        );

        for (const result of results.runs) {
          if (result.ok && result.output.deleted) {
            deletedDocuments++;
            deletedPages += result.output.pagesDeleted;
          }
        }
      }
    }

    await db.$transaction([
      db.ingestJob.delete({
        where: { id: ingestJob.id },
        select: { id: true },
      }),
      db.namespace.update({
        where: { id: ingestJob.namespaceId },
        data: {
          ...(deletedDocuments > 0 && {
            totalDocuments: { decrement: deletedDocuments },
          }),
          ...(deletedPages > 0 && {
            totalPages: { decrement: deletedPages },
          }),
          totalIngestJobs: {
            decrement: 1,
          },
          organization: {
            update: {
              totalIngestJobs: { decrement: 1 },
              ...(deletedDocuments > 0 && {
                totalDocuments: { decrement: deletedDocuments },
              }),
              // deleted pages keep counting towards the quota until the
              // next billing cycle, so we don't decrement totalPages here
              ...(deletedPages > 0 && {
                deletedPages: { increment: deletedPages },
              }),
            },
          },
        },
      }),
    ]);

    // Emit ingest_job.deleted webhook (skip if deleting namespace/org)
    if (!skipWebhooks) {
      await emitIngestJobWebhook({
        trigger: "ingest_job.deleted",
        ingestJob: {
          id: ingestJob.id,
          name: ingestJob.name,
          namespaceId: ingestJob.namespaceId,
          organizationId: ingestJob.namespace.organizationId,
          status: "DELETING",
          error: ingestJob.error,
          createdAt: ingestJob.createdAt,
          updatedAt: new Date(),
        },
      });
    }

    return {
      jobId: ingestJob.id,
      deleted: true,
    };
  }),
});
