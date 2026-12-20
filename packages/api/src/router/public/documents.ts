import { DocumentSchema } from "@agentset/api-contract/schemas/document";
import { DocumentStatus } from "@agentset/db";
import { presignChunksDownloadUrl, presignGetUrl } from "@agentset/storage";
import { normalizeId } from "@agentset/utils";

import { AgentsetApiError } from "../../errors";
import { pub } from "../../orpc/base";
import { toDocumentOutput } from "../../orpc/mappers/document";
import { scopedNamespace } from "../../orpc/middleware/namespace";
import { deleteDocument } from "../../services/documents/delete";
import {
  getDocument,
  getDocumentSource,
  getDocumentStatus,
} from "../../services/documents/get";
import { listDocuments } from "../../services/documents/list";
import { paginateResults } from "../../services/pagination";

/** The raw document id of `{documentId}`; 400 when it is only the prefix. */
const documentIdOf = (input: { documentId: string }) => {
  const documentId = normalizeId(input.documentId, "doc_");
  if (!documentId) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Invalid document ID",
    });
  }
  return documentId;
};

const notFound = () =>
  new AgentsetApiError({ code: "not_found", message: "Document not found" });

/**
 * P14: newest first by default; `ingestJobId` takes either id form.
 * `x-tenant-id` filters, none = all. `properties` stays null until L2-08
 * (B-3).
 */
const list = pub.documents.list.handler(async ({ input, context }) => {
  const documents = await listDocuments({
    namespaceId: scopedNamespace(context).id,
    tenantId: context.tenantId,
    query: input,
  });
  // parsed one by one, as legacy: a bad row's 422 names the field, not its index
  const { records, pagination } = paginateResults(
    input,
    documents.map((document) =>
      DocumentSchema.parse(toDocumentOutput(document)),
    ),
  );
  return { data: records, pagination };
});

/** P15: any tenant's document of the namespace. */
const get = pub.documents.get.handler(async ({ input, context }) => {
  const document = await getDocument({
    documentId: documentIdOf(input),
    namespaceId: scopedNamespace(context).id,
  });
  if (!document) throw notFound();
  return toDocumentOutput(document);
});

/**
 * P16: queues the deletion and answers 200 with the document (B-2: the
 * spec keeps 204 until L2-10). The body is ignored.
 */
const del = pub.documents.delete.handler(async ({ input, context }) => {
  const namespace = scopedNamespace(context);
  const document = await getDocumentStatus({
    documentId: documentIdOf(input),
    namespaceId: namespace.id,
  });
  if (!document) throw notFound();
  if (
    document.status === DocumentStatus.QUEUED_FOR_DELETE ||
    document.status === DocumentStatus.DELETING
  ) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Document is already being deleted",
    });
  }

  const deleted = await deleteDocument({
    documentId: document.id,
    organizationId: namespace.organizationId,
  });
  return toDocumentOutput(deleted);
});

/** P17: a presigned GET of the chunks file of a completed document. The body is ignored. */
const getChunksDownloadUrl = pub.documents.getChunksDownloadUrl.handler(
  async ({ input, context }) => {
    const namespace = scopedNamespace(context);
    const document = await getDocumentStatus({
      documentId: documentIdOf(input),
      namespaceId: namespace.id,
    });
    if (!document) throw notFound();
    if (document.status !== DocumentStatus.COMPLETED) {
      throw new AgentsetApiError({
        code: "bad_request",
        message: "Chunks are only available for completed documents",
      });
    }

    const url = await presignChunksDownloadUrl(namespace.id, document.id);
    if (!url) {
      throw new AgentsetApiError({
        code: "not_found",
        message: "Chunks file not found",
      });
    }
    return { url };
  },
);

/** P18: a presigned GET of a managed file's source. The body is ignored. */
const getFileDownloadUrl = pub.documents.getFileDownloadUrl.handler(
  async ({ input, context }) => {
    const document = await getDocumentSource({
      documentId: documentIdOf(input),
      namespaceId: scopedNamespace(context).id,
    });
    if (!document) throw notFound();
    if (document.source.type !== "MANAGED_FILE") {
      throw new AgentsetApiError({
        code: "bad_request",
        message: "File download is only available for managed files",
      });
    }

    const { url } = await presignGetUrl(document.source.key, {
      fileName: document.name ?? undefined,
    });
    return { url };
  },
);

export const documents = {
  list,
  get,
  delete: del,
  getChunksDownloadUrl,
  getFileDownloadUrl,
};
