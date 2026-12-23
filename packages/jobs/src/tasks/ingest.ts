import { schemaTask, wait } from "@trigger.dev/sdk";
import { eq } from "drizzle-orm";

import type { Db } from "@agentset/db";
import type { Document } from "@agentset/db/types";
import type {
  CrawlPartitionBody,
  CrawlPartitionResult,
  YoutubePartitionBody,
  YoutubePartitionResult,
} from "@agentset/engine";
import {
  document as documentTable,
  firstOrThrow,
  ingestJob as ingestJobTable,
  NotFoundError,
  updateOrThrow,
  whereOf,
} from "@agentset/db";
import { DocumentStatus, IngestJobStatus } from "@agentset/db/enums";
import { isFreePlan } from "@agentset/stripe/plans";
import { chunkArray, REGION_FEATURES } from "@agentset/utils";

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
import { startPartitionCall } from "../partition-api";
import {
  getDocumentJobPayload,
  TRIGGER_INGESTION_JOB_ID,
  triggerIngestionJobBodySchema,
  triggerRegionOptions,
} from "../schema";
import {
  emitBulkDocumentWebhooks,
  emitDocumentWebhook,
  emitIngestJobWebhook,
} from "../webhook";
import { processDocument } from "./process-document";
import {
  DataProcessingFailedEmail,
  DataReadyEmail,
  sendEmail,
} from "@agentset/emails";
import { getOrganizationOwner } from "@agentset/webhooks/server";

const BATCH_SIZE = 30;

// the ingest job fields of its webhooks
const ingestJobEventColumns = {
  id: ingestJobTable.id,
  name: ingestJobTable.name,
  namespaceId: ingestJobTable.namespaceId,
  status: ingestJobTable.status,
  error: ingestJobTable.error,
  createdAt: ingestJobTable.createdAt,
  updatedAt: ingestJobTable.updatedAt,
};

/** Prisma `document.create`: inserts one document and returns its row. */
const insertDocument = async (
  db: Db,
  values: typeof documentTable.$inferInsert,
) =>
  firstOrThrow((await db.insert(documentTable).values(values).returning())[0]);

export const ingestJob = schemaTask({
  id: TRIGGER_INGESTION_JOB_ID,
  maxDuration: 60 * 60 * 12, // 12 hours
  queue: {
    concurrencyLimit: 90,
  },
  retry: {
    maxAttempts: 1,
  },
  schema: triggerIngestionJobBodySchema,
  onFailure: sanitizeHookErrors(async ({ payload, error }) => {
    const db = getDrizzle();

    const errorMessage = getTaskFailureMessage(error);

    try {
      const ingestJob = await updateOrThrow(
        db
          .update(ingestJobTable)
          .set({
            status: IngestJobStatus.FAILED,
            error: errorMessage,
            failedAt: new Date(),
          })
          .where(eq(ingestJobTable.id, payload.jobId))
          .returning(ingestJobEventColumns),
        "Ingestion job not found",
      );

      // Emit ingest_job.error webhook
      await emitIngestJobWebhook({
        trigger: "ingest_job.error",
        ingestJob: {
          ...ingestJob,
          organizationId: payload.organizationId,
        },
      });
    } catch (e) {
      // skip not found errors
      if (e instanceof NotFoundError) {
        return;
      }

      throw e;
    }
  }),
  run: sanitizeRunErrors(async ({ jobId }, { ctx }) => {
    const db = getDrizzle();

    // Get ingestion job configuration
    const ingestionJob = await db.query.ingestJob.findFirst({
      where: whereOf({ id: jobId }),
      with: {
        namespace: {
          columns: {
            id: true,
            slug: true,
            name: true,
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

    if (!ingestionJob) {
      throw new Error("Ingestion job not found");
    }

    if (
      ingestionJob.payload.type === "YOUTUBE" &&
      !REGION_FEATURES.youtubeIngestion
    ) {
      throw new Error("This ingest source is not available in this region");
    }

    // Update status to pre-processing
    await updateOrThrow(
      db
        .update(ingestJobTable)
        .set({
          status: IngestJobStatus.PRE_PROCESSING,
          preProcessingAt: new Date(),
        })
        .where(eq(ingestJobTable.id, ingestionJob.id))
        .returning({ id: ingestJobTable.id }),
      "Ingestion job not found",
    );

    const commonData = {
      status: DocumentStatus.QUEUED,
      tenantId: ingestionJob.tenantId,
      ingestJobId: ingestionJob.id,
      namespaceId: ingestionJob.namespace.id,
    } satisfies Partial<typeof documentTable.$inferInsert>;

    let documentsIds: string[] = [];
    let overLimitCount = 0;

    if (ingestionJob.payload.type === "CRAWL") {
      const token = await wait.createToken({ timeout: "2h" });

      const body: CrawlPartitionBody = {
        url: ingestionJob.payload.url,
        extra_metadata: {
          ...ingestionJob.config?.metadata,
          ...(ingestionJob.tenantId && { tenantId: ingestionJob.tenantId }),
        },
        crawl_options: {
          max_depth: ingestionJob.payload?.maxDepth,
          limit: ingestionJob.payload?.limit,
          exclude_paths: ingestionJob.payload?.excludePaths,
          include_paths: ingestionJob.payload?.includePaths,
          headers: ingestionJob.payload?.headers,
        },
        chunk_options: {
          chunk_size: ingestionJob.config?.chunkSize,
        },
        trigger_token_id: token.id,
        trigger_access_token: token.publicAccessToken,
        namespace_id: ingestionJob.namespace.id,
      };

      await startPartitionCall("/crawl", JSON.stringify(body));

      const result = await wait
        .forToken<CrawlPartitionResult | undefined>(token.id)
        .unwrap();

      if (!result || result.status !== 200) throw new Error("Partition Error");

      // Fetch fresh org data for limit checks
      const org = firstOrThrow(
        await db.query.organization.findFirst({
          where: whereOf({ id: ingestionJob.namespace.organization.id }),
          columns: { plan: true, pagesLimit: true, totalPages: true },
        }),
        "Organization not found",
      );

      const allowOverage = !isFreePlan(org.plan);
      const availablePages = allowOverage
        ? Infinity
        : org.pagesLimit - org.totalPages;
      let usedPages = 0;

      const batchDocuments = chunkArray(result.documents, 20);
      for (const batch of batchDocuments) {
        const docsWithStatus = batch.map((doc) => {
          const docPages = doc.total_characters / 1000;
          const isOverLimit =
            !allowOverage && usedPages + docPages > availablePages;

          if (!isOverLimit) {
            usedPages += docPages;
          } else {
            overLimitCount++;
          }

          return {
            ...commonData,
            id: doc.id,
            status: isOverLimit ? DocumentStatus.FAILED : DocumentStatus.QUEUED,
            error: isOverLimit ? "Pages limit exceeded" : null,
            name: doc.url,
            source: {
              type: "CRAWLED_PAGE" as const,
            },
            totalCharacters: doc.total_characters,
            totalChunks: doc.total_chunks,
            totalPages: docPages,
            documentProperties: {
              fileSize: doc.total_bytes,
              mimeType: "text/html",
            },
            failedAt: isOverLimit ? new Date() : null,
          };
        });

        const createdDocs = await db
          .insert(documentTable)
          .values(docsWithStatus)
          .returning({ id: documentTable.id, status: documentTable.status });

        // Only add QUEUED docs to processing queue
        documentsIds = documentsIds.concat(
          createdDocs
            .filter((doc) => doc.status === DocumentStatus.QUEUED)
            .map((doc) => doc.id),
        );
      }
    } else if (ingestionJob.payload.type === "YOUTUBE") {
      const token = await wait.createToken({ timeout: "2h" });
      const options = ingestionJob.payload;

      const body: YoutubePartitionBody = {
        urls: ingestionJob.payload.urls,
        transcript_languages: options?.transcriptLanguages,
        include_metadata: options?.includeMetadata,
        extra_metadata: {
          ...ingestionJob.config?.metadata,
          ...(ingestionJob.tenantId && { tenantId: ingestionJob.tenantId }),
        },
        chunk_options: {
          chunk_size: ingestionJob.config?.chunkSize,
        },
        trigger_token_id: token.id,
        trigger_access_token: token.publicAccessToken,
        namespace_id: ingestionJob.namespace.id,
      };

      await startPartitionCall("/youtube", JSON.stringify(body));

      const result = await wait
        .forToken<YoutubePartitionResult | undefined>(token.id)
        .unwrap();

      if (!result || result.status !== 200) {
        throw new Error("Partition Error");
      }

      // Fetch fresh org data for limit checks
      const org = firstOrThrow(
        await db.query.organization.findFirst({
          where: whereOf({ id: ingestionJob.namespace.organization.id }),
          columns: { plan: true, pagesLimit: true, totalPages: true },
        }),
        "Organization not found",
      );

      const allowOverage = !isFreePlan(org.plan);
      const availablePages = allowOverage
        ? Infinity
        : org.pagesLimit - org.totalPages;
      let usedPages = 0;

      const batchDocuments = chunkArray(result.documents, 20);
      for (const batch of batchDocuments) {
        const docsWithStatus = batch.map((doc) => {
          const docPages = doc.total_characters / 1000;
          const isOverLimit =
            !allowOverage && usedPages + docPages > availablePages;

          if (!isOverLimit) {
            usedPages += docPages;
          } else {
            overLimitCount++;
          }

          return {
            ...commonData,
            id: doc.id,
            status: isOverLimit ? DocumentStatus.FAILED : DocumentStatus.QUEUED,
            error: isOverLimit ? "Pages limit exceeded" : null,
            name: doc.title,
            source: {
              type: "YOUTUBE_VIDEO" as const,
              videoId: doc.video_id,
            },
            totalCharacters: doc.total_characters,
            totalChunks: doc.total_chunks,
            totalPages: docPages,
            documentProperties: {
              fileSize: doc.total_bytes,
              mimeType: "text/markdown",
            },
            failedAt: isOverLimit ? new Date() : null,
          };
        });

        const createdDocs = await db
          .insert(documentTable)
          .values(docsWithStatus)
          .returning();

        // Emit document.queued webhooks for all created documents (bulk operation)
        await emitBulkDocumentWebhooks({
          trigger: "document.queued",
          documents: createdDocs.map((doc) => ({
            ...doc,
            organizationId: ingestionJob.namespace.organization.id,
          })),
          organizationId: ingestionJob.namespace.organization.id,
          namespaceId: ingestionJob.namespace.id,
        });

        // Only add QUEUED docs to processing queue
        documentsIds = documentsIds.concat(
          createdDocs
            .filter((doc) => doc.status === DocumentStatus.QUEUED)
            .map((doc) => doc.id),
        );
      }
    } else if (
      ingestionJob.payload.type === "FILE" ||
      ingestionJob.payload.type === "TEXT" ||
      ingestionJob.payload.type === "MANAGED_FILE"
    ) {
      const commonDocumentData = {
        name: ingestionJob.payload.fileName,
        // TODO: bring this back when we implement document external ID
        // externalId: ingestionJob.payload.externalId,
      };
      let createdDocument: Document | null = null;

      // Handle single document types
      if (ingestionJob.payload.type === "TEXT") {
        const { text } = ingestionJob.payload;
        const document = await insertDocument(db, {
          ...commonData,
          ...commonDocumentData,
          source: {
            type: "TEXT",
            text,
          },
          totalCharacters: text.length,
        });

        createdDocument = document;
        documentsIds = [document.id];
      } else if (ingestionJob.payload.type === "FILE") {
        const { fileUrl } = ingestionJob.payload;
        const document = await insertDocument(db, {
          ...commonData,
          ...commonDocumentData,
          source: {
            type: "FILE",
            fileUrl: fileUrl,
          },
        });

        createdDocument = document;
        documentsIds = [document.id];
      } else if (ingestionJob.payload.type === "MANAGED_FILE") {
        const { key } = ingestionJob.payload;
        const document = await insertDocument(db, {
          ...commonData,
          ...commonDocumentData,
          source: {
            type: "MANAGED_FILE",
            key: key,
          },
        });

        createdDocument = document;
        documentsIds = [document.id];
      }

      if (createdDocument) {
        await emitDocumentWebhook({
          trigger: "document.queued",
          document: {
            ...createdDocument,
            organizationId: ingestionJob.namespace.organization.id,
          },
        });
      }
    } else {
      // Handle batch document creation for multi-file types
      const batches = chunkArray(ingestionJob.payload.items, 20);

      for (let i = 0; i < batches.length; i++) {
        const fileBatch = batches[i]!;
        const batchResult = await db
          .insert(documentTable)
          .values(
            fileBatch.map(
              ({
                config,
                fileName,
                // externalId,
                ...file
              }) => ({
                ...commonData,
                // TODO: bring this back when we implement document external ID
                // externalId: file.externalId,
                name: fileName,
                source: file,
                config,
              }),
            ),
          )
          .returning();

        // Emit document.queued webhooks for all created documents (bulk operation)
        await emitBulkDocumentWebhooks({
          trigger: "document.queued",
          documents: batchResult.map((doc) => ({
            ...doc,
            organizationId: ingestionJob.namespace.organization.id,
          })),
          organizationId: ingestionJob.namespace.organization.id,
          namespaceId: ingestionJob.namespace.id,
        });
        documentsIds = documentsIds.concat(batchResult.map((doc) => doc.id));
      }
    }

    const updatedJobForProcessing = await db.transaction(async (tx) => {
      // Update total documents in namespace + organization
      await updateNamespaceCounters(tx, ingestionJob.namespace.id, {
        totalDocuments: documentsIds.length,
      });
      await updateOrganizationCounters(
        tx,
        ingestionJob.namespace.organization.id,
        { totalDocuments: documentsIds.length },
      );
      // Update status to processing
      return updateOrThrow(
        tx
          .update(ingestJobTable)
          .set({
            status: IngestJobStatus.PROCESSING,
            processingAt: new Date(),
          })
          .where(eq(ingestJobTable.id, ingestionJob.id))
          .returning(ingestJobEventColumns),
        "Ingestion job not found",
      );
    });

    // Emit ingest_job.processing webhook
    await emitIngestJobWebhook({
      trigger: "ingest_job.processing",
      ingestJob: {
        ...updatedJobForProcessing,
        organizationId: ingestionJob.namespace.organization.id,
      },
    });

    const chunks = chunkArray(documentsIds, BATCH_SIZE);
    let success = true;
    let totalPages = 0;
    for (const chunk of chunks) {
      const handles = await processDocument.batchTriggerAndWait(
        chunk.map((documentId) => ({
          payload: getDocumentJobPayload({
            documentId: documentId,
            ingestJob: ingestionJob,
          }),
          options: {
            tags: [`doc_${documentId}`],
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

    const jobFailed = !success || overLimitCount > 0;
    const jobError = !success
      ? "Failed to process documents"
      : overLimitCount > 0
        ? `${overLimitCount} document(s) exceeded pages limit`
        : null;

    const updatedJob = await db.transaction(async (tx) => {
      const job = await updateOrThrow(
        tx
          .update(ingestJobTable)
          .set(
            !jobFailed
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
                  error: jobError,
                },
          )
          .where(eq(ingestJobTable.id, ingestionJob.id))
          .returning(ingestJobEventColumns),
        "Ingestion job not found",
      );
      // totalPages is negative when re-processing shrank documents
      await updateNamespaceCounters(tx, ingestionJob.namespace.id, {
        totalPages,
      });
      await updateOrganizationCounters(
        tx,
        ingestionJob.namespace.organization.id,
        { totalPages },
      );
      return job;
    });

    // Emit webhook for job completion
    await emitIngestJobWebhook({
      trigger: jobFailed ? "ingest_job.error" : "ingest_job.ready",
      ingestJob: {
        ...updatedJob,
        organizationId: ingestionJob.namespace.organization.id,
      },
    });

    // Send notification email when all processing in the namespace is done
    try {
      const activeJobCount = await db.ingestJob.count({
        where: {
          namespaceId: ingestionJob.namespace.id,
          id: { not: ingestionJob.id },
          status: {
            in: [
              IngestJobStatus.BACKLOG,
              IngestJobStatus.QUEUED,
              IngestJobStatus.QUEUED_FOR_RESYNC,
              IngestJobStatus.PRE_PROCESSING,
              IngestJobStatus.PROCESSING,
            ],
          },
        },
      });

      if (activeJobCount === 0) {
        const owner = await getOrganizationOwner({
          db,
          organizationId: ingestionJob.namespace.organization.id,
        });

        if (owner) {
          if (!jobFailed) {
            await sendEmail({
              email: owner.email,
              subject: "Your data is ready!",
              react: DataReadyEmail({
                email: owner.email,
                namespace: {
                  name: ingestionJob.namespace.name,
                  slug: ingestionJob.namespace.slug,
                },
                organization: owner.organization,
              }),
              variant: "notifications",
            });
          } else {
            await sendEmail({
              email: owner.email,
              subject: "There was an issue processing your data",
              react: DataProcessingFailedEmail({
                email: owner.email,
                namespace: {
                  name: ingestionJob.namespace.name,
                  slug: ingestionJob.namespace.slug,
                },
                organization: owner.organization,
                error: jobError || "Failed to process documents",
              }),
              variant: "notifications",
            });
          }
        }
      }
    } catch {
      // Email notification is best-effort — don't fail the ingest job
    }

    return {
      ingestionJobId: ingestionJob.id,
      documentsCreated: documentsIds.length,
    };
  }),
});
