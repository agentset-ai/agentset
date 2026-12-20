import { schemaTask } from "@trigger.dev/sdk";
import { eq, inArray } from "drizzle-orm";

import {
  document as documentTable,
  ingestJob as ingestJobTable,
  updateOrThrow,
  whereOf,
} from "@agentset/db/drizzle";
import { DocumentStatus, IngestJobStatus } from "@agentset/db/enums";
import { chunkArray } from "@agentset/utils";

import {
  updateNamespaceCounters,
  updateOrganizationCounters,
} from "../counters";
import { getDrizzle } from "../db";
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
    const db = getDrizzle();

    // Get ingest job data
    const ingestJob = await db.query.ingestJob.findFirst({
      where: whereOf({ id: jobId }),
      columns: {
        id: true,
        name: true,
        tenantId: true,
        payload: true,
        namespaceId: true,
        status: true,
        error: true,
        createdAt: true,
        updatedAt: true,
      },
      with: {
        namespace: {
          columns: {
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
    await updateOrThrow(
      db
        .update(ingestJobTable)
        .set({ status: IngestJobStatus.DELETING })
        .where(eq(ingestJobTable.id, ingestJob.id))
        .returning({ id: ingestJobTable.id }),
      "Ingest job not found",
    );

    // Cancel any running workflows for this ingest job
    // Note: In Trigger.dev, we can't directly cancel runs like in Upstash,
    // but we can track this for monitoring purposes
    // TODO: cancel document workflows
    // TODO: cancel ingest job workflow

    // Get all documents for this ingest job
    const documents = await db.query.document.findMany({
      where: whereOf({ ingestJobId: ingestJob.id }),
      columns: { id: true },
    });

    let deletedDocuments = 0;
    let deletedPages = 0;

    // Trigger document deletion tasks (parent-child pattern)
    if (documents.length > 0) {
      // Update document statuses to deleting
      // a port of updateMany: documents deleted meanwhile are skipped
      // ast-grep-ignore: drizzle-r8-returning
      await db
        .update(documentTable)
        .set({ status: DocumentStatus.DELETING })
        .where(
          inArray(
            documentTable.id,
            documents.map((d) => d.id),
          ),
        );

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

    await db.transaction(async (tx) => {
      await updateOrThrow(
        tx
          .delete(ingestJobTable)
          .where(eq(ingestJobTable.id, ingestJob.id))
          .returning({ id: ingestJobTable.id }),
        "Ingest job not found",
      );
      await updateNamespaceCounters(tx, ingestJob.namespaceId, {
        ...(deletedDocuments > 0 && { totalDocuments: -deletedDocuments }),
        ...(deletedPages > 0 && { totalPages: -deletedPages }),
        totalIngestJobs: -1,
      });
      await updateOrganizationCounters(tx, ingestJob.namespace.organizationId, {
        totalIngestJobs: -1,
        ...(deletedDocuments > 0 && { totalDocuments: -deletedDocuments }),
        // deleted pages keep counting towards the quota until the
        // next billing cycle, so we don't decrement totalPages here
        ...(deletedPages > 0 && { deletedPages }),
      });
    });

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
