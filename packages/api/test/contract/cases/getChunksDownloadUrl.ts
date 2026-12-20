import type { OperationCases } from "../types";
import { ignoredBodyCases, namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/documents`;
const base = {
  method: "POST",
  path: `${path}/doc_docdone/chunks-download-url`,
} as const;

export const getChunksDownloadUrl: OperationCases = {
  op: "getChunksDownloadUrl",
  cases: [
    { ...base, name: "ok", title: "presigned 24 h GET of chunks.json" },
    {
      ...base,
      name: "not-completed",
      title: "queued document -> 400",
      path: `${path}/doc_docqueued/chunks-download-url`,
    },
    {
      ...base,
      name: "chunks-missing",
      title: "completed but no chunks file -> 404",
      path: `${path}/doc_docnochunks/chunks-download-url`,
    },
    {
      ...base,
      name: "not-found",
      title: "unknown document -> 404",
      path: `${path}/doc_docmissing/chunks-download-url`,
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases(
      "POST",
      "/documents/doc_docdone/chunks-download-url",
    ),
  ],
};
