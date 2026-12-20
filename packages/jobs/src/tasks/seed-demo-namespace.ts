import { schemaTask } from "@trigger.dev/sdk";
import { eq } from "drizzle-orm";

import type { PartitionBatch } from "@agentset/engine";
import {
  document as documentTable,
  firstOrThrow,
  ingestJob as ingestJobTable,
  updateOrThrow,
  whereOf,
} from "@agentset/db/drizzle";
import {
  DocumentStatus,
  IngestJobStatus,
  NamespaceStatus,
} from "@agentset/db/enums";
import { getDemoTemplate } from "@agentset/demo";
import { getNamespaceVectorStore } from "@agentset/engine";
import { makeChunksKey, uploadObject } from "@agentset/storage";
import { chunkArray, REGION_FEATURES } from "@agentset/utils";

import {
  updateNamespaceCounters,
  updateOrganizationCounters,
} from "../counters";
import { getDrizzle } from "../db";
import { sanitizeRunErrors } from "../errors";
import {
  SEED_DEMO_NAMESPACE_JOB_ID,
  seedDemoNamespaceBodySchema,
} from "../schema";

const UPSERT_BATCH_SIZE = 30;

type DemoSeedDocument = {
  metadata: {
    filename: string;
    namespaceId: string; // will be {NAMESPACE_ID}
    documentId: string; // will be {DOCUMENT_ID}
  };
  total_characters: number;
  total_chunks: number;
  document_properties: { fileSize: number; mimeType: string };
  total_tokens: number;
  total_pages?: number;
  chunks: (PartitionBatch[number] & { embedding: number[] })[];
};

const getDocumentPages = (document: DemoSeedDocument) => {
  if (document.total_pages) return document.total_pages;
  return document.total_characters / 1000;
};

const uploadChunksFile = async (
  document: DemoSeedDocument,
  namespaceId: string,
  documentId: string,
) => {
  const key = makeChunksKey(namespaceId, documentId);
  const chunksFile = JSON.stringify({
    ...document,
    total_pages: undefined,
    total_tokens: undefined,
    document_properties: undefined,
    metadata: {
      ...document.metadata,
      namespaceId,
      documentId,
    },
    chunks: document.chunks.map((chunk) => ({
      ...chunk,
      embedding: undefined,
    })),
  });
  await uploadObject(key, chunksFile);
};

export const seedDemoNamespace = schemaTask({
  id: SEED_DEMO_NAMESPACE_JOB_ID,
  maxDuration: 60 * 5, // 5 minutes
  queue: {
    concurrencyLimit: 90,
  },
  retry: {
    maxAttempts: 1,
  },
  schema: seedDemoNamespaceBodySchema,
  run: sanitizeRunErrors(async (payload) => {
    const { namespaceId, organizationId, templateId } = payload;
    if (!REGION_FEATURES.demoTemplates) {
      throw new Error("Demo templates are not available in this region");
    }

    const template = getDemoTemplate(templateId);
    if (!template) throw new Error("Template not found");

    const db = getDrizzle();
    const namespace = await db.query.namespace.findFirst({
      where: whereOf({
        id: namespaceId,
        organizationId,
        status: NamespaceStatus.ACTIVE,
      }),
      columns: {
        id: true,
        demoId: true,
        vectorStoreConfig: true,
        organizationId: true,
      },
    });

    if (!namespace) throw new Error("Namespace not found");

    const vectorStore = await getNamespaceVectorStore(namespace);
    const ingestJob = await db.transaction(async (tx) => {
      const [job] = await tx
        .insert(ingestJobTable)
        .values({
          namespaceId: namespace.id,
          status: IngestJobStatus.PROCESSING,
          name: template.name,
          payload: template.ingestJob,
          queuedAt: new Date(),
          processingAt: new Date(),
        })
        .returning({ id: ingestJobTable.id });
      await updateNamespaceCounters(tx, namespace.id, { totalIngestJobs: 1 });
      await updateOrganizationCounters(tx, namespace.organizationId, {
        totalIngestJobs: 1,
      });
      return firstOrThrow(job);
    });

    let totalDocuments = 0;
    let totalPages = 0;

    try {
      for (const seededDocument of template.ingestJob.items) {
        // replace extension with -chunks.json
        const chunksUrl = seededDocument.fileUrl.replace(
          /\.[^/.]+$/,
          "-chunks.json",
        );

        const chunksFile = (await (
          await fetch(chunksUrl)
        ).json()) as DemoSeedDocument;
        const totalDocumentPages = getDocumentPages(chunksFile);

        const document = firstOrThrow(
          (
            await db
              .insert(documentTable)
              .values({
                name: seededDocument.fileName,
                source: {
                  type: "FILE",
                  fileUrl: seededDocument.fileUrl,
                },
                namespaceId: namespace.id,
                ingestJobId: ingestJob.id,
                status: DocumentStatus.PROCESSING,
                totalCharacters: chunksFile.total_characters,
                totalChunks: chunksFile.total_chunks,
                totalTokens: chunksFile.total_tokens,
                totalPages: totalDocumentPages,
                documentProperties: chunksFile.document_properties,
                queuedAt: new Date(),
                processingAt: new Date(),
              })
              .returning({ id: documentTable.id })
          )[0],
        );

        const vectorChunks = chunksFile.chunks.map((chunk) => {
          return {
            documentId: document.id,
            chunk: {
              id: chunk.id,
              text: chunk.text,
              metadata: {
                ...chunksFile.metadata,
                documentId: document.id,
                namespaceId: namespace.id,
                ...chunk.metadata,
              },
            },
            embedding: chunk.embedding,
          };
        });

        for (const batch of chunkArray(vectorChunks, UPSERT_BATCH_SIZE)) {
          await vectorStore.upsert({ chunks: batch });
        }

        // allow users to view the chunks file in the UI
        await uploadChunksFile(chunksFile, namespace.id, document.id);

        await updateOrThrow(
          db
            .update(documentTable)
            .set({
              status: DocumentStatus.COMPLETED,
              completedAt: new Date(),
            })
            .where(eq(documentTable.id, document.id))
            .returning({ id: documentTable.id }),
          "Document not found",
        );

        totalDocuments += 1;
        totalPages += totalDocumentPages;
      }

      await db.transaction(async (tx) => {
        await updateOrThrow(
          tx
            .update(ingestJobTable)
            .set({
              status: IngestJobStatus.COMPLETED,
              completedAt: new Date(),
            })
            .where(eq(ingestJobTable.id, ingestJob.id))
            .returning({ id: ingestJobTable.id }),
          "Ingest job not found",
        );
        await updateNamespaceCounters(tx, namespace.id, {
          totalDocuments,
          totalPages,
        });
        await updateOrganizationCounters(tx, namespace.organizationId, {
          totalDocuments,
          totalPages,
        });
      });

      return {
        namespaceId,
        organizationId,
        templateId,
        ingestJobId: ingestJob.id,
        totalDocuments,
        totalPages,
      };
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : "Unknown error";

      await updateOrThrow(
        db
          .update(ingestJobTable)
          .set({
            status: IngestJobStatus.FAILED,
            error: errorMessage,
            failedAt: new Date(),
          })
          .where(eq(ingestJobTable.id, ingestJob.id))
          .returning({ id: ingestJobTable.id }),
        "Ingest job not found",
      );

      throw error;
    }
  }),
});
