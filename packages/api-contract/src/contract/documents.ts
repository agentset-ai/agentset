import { z } from "zod/v4";

import { makeCodeSamples, ts } from "../openapi/v1/code-samples";
import {
  documentIdPathSchema,
  namespaceIdPathSchema,
  tenantHeaderSchema,
} from "../openapi/v1/utils";
import { DocumentSchema, getDocumentsSchema } from "../schemas/document";
import { documentPath, namespacePath, paginated, pub } from "./base";

const list = pub
  .route({
    method: "GET",
    path: "/v1/namespace/{namespaceId}/documents",
    operationId: "listDocuments",
    summary: "Retrieve a list of documents",
    description:
      "Retrieve a paginated list of documents for the authenticated organization.",
    tags: ["Documents"],
    successStatus: 200,
    successDescription: "The retrieved ingest jobs",
  })
  .meta({
    legacy: {
      envelope: "paginated",
      routeName: "GET /v1/namespace/[namespaceId]/documents",
      params: [namespaceIdPathSchema, tenantHeaderSchema],
      query: getDocumentsSchema,
      extensions: {
        "x-speakeasy-name-override": "list",
        "x-speakeasy-pagination": {
          type: "cursor",
          inputs: [
            {
              name: "cursor",
              in: "parameters",
              type: "cursor",
            },
          ],
          outputs: {
            nextCursor: "$.pagination.nextCursor",
          },
        },
        ...makeCodeSamples(ts`
const docs = await ns.documents.all();
console.log(docs);
`),
      },
    },
  })
  .input(getDocumentsSchema.extend(namespacePath))
  .output(paginated(DocumentSchema));

const get = pub
  .route({
    method: "GET",
    path: "/v1/namespace/{namespaceId}/documents/{documentId}",
    operationId: "getDocument",
    summary: "Retrieve a document",
    description: "Retrieve the info for a document.",
    tags: ["Documents"],
    successStatus: 200,
    successDescription: "The retrieved ingest job",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "GET /v1/namespace/[namespaceId]/documents/[documentId]",
      params: [namespaceIdPathSchema, documentIdPathSchema, tenantHeaderSchema],
      extensions: {
        "x-speakeasy-name-override": "get",
        ...makeCodeSamples(ts`
const document = await ns.documents.get("doc_123");
console.log(document);
`),
      },
    },
  })
  .input(z.object(documentPath))
  .output(DocumentSchema);

/** Body ignored. */
const del = pub
  .route({
    method: "DELETE",
    path: "/v1/namespace/{namespaceId}/documents/{documentId}",
    operationId: "deleteDocument",
    summary: "Delete a document",
    description: "Delete a document for the authenticated organization.",
    tags: ["Documents"],
    successStatus: 200,
    successDescription: "The deleted document",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "DELETE /v1/namespace/[namespaceId]/documents/[documentId]",
      specSuccessStatus: 204,
      params: [namespaceIdPathSchema, documentIdPathSchema, tenantHeaderSchema],
      extensions: {
        "x-speakeasy-name-override": "delete",
        "x-speakeasy-max-method-params": 1,
        ...makeCodeSamples(ts`
await ns.documents.delete("doc_123");
console.log("Document queued for deletion");
`),
      },
    },
  })
  .input(z.object(documentPath))
  .output(DocumentSchema);

const downloadUrl = z.object({ url: z.string() });

/** Body ignored. */
const getChunksDownloadUrl = pub
  .route({
    method: "POST",
    path: "/v1/namespace/{namespaceId}/documents/{documentId}/chunks-download-url",
    operationId: "getChunksDownloadUrl",
    summary: "Get chunks download URL",
    description:
      "Get a presigned download URL for a document's chunks. Only available for completed documents.",
    tags: ["Documents"],
    successStatus: 200,
    successDescription: "The presigned download URL for the chunks",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName:
        "POST /v1/namespace/[namespaceId]/documents/[documentId]/chunks-download-url",
      params: [namespaceIdPathSchema, documentIdPathSchema],
      extensions: {
        "x-speakeasy-name-override": "getChunksDownloadUrl",
        ...makeCodeSamples(ts`
const { url } = await ns.documents.getChunksDownloadUrl("doc_123");
const data = await (await fetch(url)).json();
console.log(data);
`),
      },
    },
  })
  .input(z.object(documentPath))
  .output(downloadUrl);

/** Body ignored. */
const getFileDownloadUrl = pub
  .route({
    method: "POST",
    path: "/v1/namespace/{namespaceId}/documents/{documentId}/file-download-url",
    operationId: "getFileDownloadUrl",
    summary: "Get file download URL",
    description:
      "Get a presigned download URL for a document's source file. Only available for documents with source type MANAGED_FILE.",
    tags: ["Documents"],
    successStatus: 200,
    successDescription: "The presigned download URL for the file",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName:
        "POST /v1/namespace/[namespaceId]/documents/[documentId]/file-download-url",
      params: [namespaceIdPathSchema, documentIdPathSchema],
      extensions: {
        "x-speakeasy-name-override": "getFileDownloadUrl",
        ...makeCodeSamples(ts`
const { url } = await ns.documents.getFileDownloadUrl("doc_123");
const file = await fetch(url);
fs.writeFileSync("file.pdf", Buffer.from(await file.arrayBuffer()));
`),
      },
    },
  })
  .input(z.object(documentPath))
  .output(downloadUrl);

export const documents = {
  list,
  get,
  delete: del,
  getChunksDownloadUrl,
  getFileDownloadUrl,
};
