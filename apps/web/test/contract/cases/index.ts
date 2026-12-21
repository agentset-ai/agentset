import type { OperationCases } from "../types";
import { createBatchUpload } from "./createBatchUpload";
import { createIngestJob } from "./createIngestJob";
import { createNamespace } from "./createNamespace";
import { createUpload } from "./createUpload";
import { deleteDocument } from "./deleteDocument";
import { deleteHosting } from "./deleteHosting";
import { deleteIngestJob } from "./deleteIngestJob";
import { deleteNamespace } from "./deleteNamespace";
import { enableHosting } from "./enableHosting";
import { getChunksDownloadUrl } from "./getChunksDownloadUrl";
import { getDocument } from "./getDocument";
import { getFileDownloadUrl } from "./getFileDownloadUrl";
import { getHosting } from "./getHosting";
import { getIngestJobInfo } from "./getIngestJobInfo";
import { getNamespace } from "./getNamespace";
import { listDocuments } from "./listDocuments";
import { listIngestJobs } from "./listIngestJobs";
import { listNamespaces } from "./listNamespaces";
import { reIngestJob } from "./reIngestJob";
import { search } from "./search";
import { updateHosting } from "./updateHosting";
import { updateHostingPut } from "./updateHostingPut";
import { updateNamespace } from "./updateNamespace";
import { updateNamespacePut } from "./updateNamespacePut";
import { warmUp } from "./warmUp";

/**
 * The 23 documented operations plus the 2 hidden PUT aliases.
 *
 * Not reachable, so no case: the P2025 fallback message "The requested
 * resource was not found." (packages/api/src/errors.ts); Prisma errors always carry a
 * message. P2025 itself only comes from races between a read and a write.
 */
export const operations: OperationCases[] = [
  listNamespaces,
  createNamespace,
  getNamespace,
  updateNamespace,
  updateNamespacePut,
  deleteNamespace,
  warmUp,
  search,
  listIngestJobs,
  createIngestJob,
  getIngestJobInfo,
  deleteIngestJob,
  reIngestJob,
  listDocuments,
  getDocument,
  deleteDocument,
  getChunksDownloadUrl,
  getFileDownloadUrl,
  createUpload,
  createBatchUpload,
  getHosting,
  enableHosting,
  updateHosting,
  updateHostingPut,
  deleteHosting,
];
