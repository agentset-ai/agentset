import { schemaTask } from "@trigger.dev/sdk";
import { eq } from "drizzle-orm";

import {
  document as documentTable,
  ingestJob as ingestJobTable,
  NotFoundError,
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
import {
  getTaskFailureMessage,
  sanitizeHookErrors,
  sanitizeRunErrors,
} from "../errors";
import {
  getDocumentJobPayload,
  RE_INGEST_JOB_ID,
  reIngestJobBodySchema,
  triggerRegionOptions,
} from "../schema";
import { emitBulkDocumentWebhooks } from "../webhook";
import { processDocument } from "./process-document";

const BATCH_SIZE = 30;

export const reIngestJob = schemaTask({
  id: RE_INGEST_JOB_ID,
  maxDuration: 60 * 60 * 12, // 12 hours
  queue: {
    concurrencyLimit: 90,
  },
  retry: {
    maxAttempts: 1,
  },
  schema: reIngestJobBodySchema,
  onFailure: sanitizeHookErrors(async ({ payload, error }) => {
    const db = getDrizzle();

    const errorMessage = getTaskFailureMessage(error);

    try {
      await updateOrThrow(
        db
          .update(ingestJobTable)
          .set({
            status: IngestJobStatus.FAILED,
            error: errorMessage,
            failedAt: new Date(),
          })
          .where(eq(ingestJobTable.id, payload.jobId))
          .returning({ id: ingestJobTable.id }),
        "Ingest job not found",
      );
    } catch (e) {
      // skip not found errors
      if (e instanceof NotFoundError) return;
      throw e;
    }
  }),
  run: sanitizeRunErrors(async ({ jobId }, { ctx }) => {
    const db = getDrizzle();

    // Get ingest job configuration
    const ingestJob = await db.query.ingestJob.findFirst({
      where: whereOf({ id: jobId }),
      with: {
        namespace: {
          columns: {
            id: true,
            embeddingConfig: true,
            vectorStoreConfig: true,
          },
          with: {
            organization: {
              columns: {
                id: true,
                plan: true,
                stripeId: true,
              },
            },
          },
        },
      },
    });

    if (!ingestJob) {
      throw new Error("Ingest job not found");
    }

    // Get all documents for this ingest job
    const documents = await db.query.document.findMany({
      where: whereOf({ ingestJobId: ingestJob.id }),
      columns: {
        id: true,
        name: true,
        namespaceId: true,
        source: true,
        totalCharacters: true,
        totalChunks: true,
        totalPages: true,
        error: true,
        createdAt: true,
        updatedAt: true,
      },
    });

    // Update status to pre-processing and reset document statuses
    await db.transaction(async (tx) => {
      await updateOrThrow(
        tx
          .update(ingestJobTable)
          .set({
            status: IngestJobStatus.PROCESSING,
            preProcessingAt: new Date(),
            processingAt: null,
            completedAt: null,
            failedAt: null,
            error: null,
          })
          .where(eq(ingestJobTable.id, ingestJob.id))
          .returning({ id: ingestJobTable.id }),
        "Ingest job not found",
      );
      // a port of updateMany: any number of documents, none is fine
      // ast-grep-ignore: drizzle-r8-returning
      await tx
        .update(documentTable)
        .set({
          status: DocumentStatus.QUEUED_FOR_RESYNC,
          queuedAt: new Date(),
          preProcessingAt: null,
          processingAt: null,
          completedAt: null,
          failedAt: null,
          error: null,
        })
        .where(eq(documentTable.ingestJobId, ingestJob.id));
    });

    // Emit document.queued_for_resync webhooks
    await emitBulkDocumentWebhooks({
      trigger: "document.queued_for_resync",
      organizationId: ingestJob.namespace.organization.id,
      namespaceId: ingestJob.namespace.id,
      documents: documents.map((doc) => ({
        ...doc,
        status: DocumentStatus.QUEUED_FOR_RESYNC,
        organizationId: ingestJob.namespace.organization.id,
      })),
    });

    const chunks = chunkArray(documents, BATCH_SIZE);
    let success = true;
    let totalPages = 0;
    for (const chunk of chunks) {
      const handles = await processDocument.batchTriggerAndWait(
        chunk.map((document) => ({
          payload: getDocumentJobPayload({
            documentId: document.id,
            cleanup: true, // Enable cleanup for re-processing
            ingestJob,
          }),
          options: {
            tags: [`doc_${document.id}`],
            priority: ctx.run.priority,
            ...triggerRegionOptions,
          },
        })),
      );

      for (const handle of handles.runs) {
        if (!handle.ok) {
          success = false;
        } else {
          totalPages += handle.output.pagesDelta;
        }
      }
    }

    await db.transaction(async (tx) => {
      await updateOrThrow(
        tx
          .update(ingestJobTable)
          .set(
            success
              ? {
                  status: IngestJobStatus.COMPLETED,
                  completedAt: new Date(),
                  failedAt: null,
                  error: null,
                }
              : {
                  status: IngestJobStatus.FAILED,
                  completedAt: null,
                  failedAt: new Date(),
                  error: "Failed to process documents",
                },
          )
          .where(eq(ingestJobTable.id, ingestJob.id))
          .returning({ id: ingestJobTable.id }),
        "Ingest job not found",
      );
      // totalPages is negative when re-processing shrank documents
      await updateNamespaceCounters(tx, ingestJob.namespace.id, {
        totalPages,
      });
      await updateOrganizationCounters(
        tx,
        ingestJob.namespace.organization.id,
        { totalPages },
      );
    });

    return {
      ingestJobId: ingestJob.id,
      documentsReprocessed: documents.length,
    };
  }),
});
