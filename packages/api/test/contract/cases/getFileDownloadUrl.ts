import type { OperationCases } from "../types";
import { ignoredBodyCases, namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/documents`;
const base = {
  method: "POST",
  path: `${path}/doc_docfile/file-download-url`,
} as const;

export const getFileDownloadUrl: OperationCases = {
  op: "getFileDownloadUrl",
  cases: [
    {
      ...base,
      name: "ok",
      title:
        "presigned 24 h GET; the document name goes unescaped into the filename",
    },
    {
      ...base,
      name: "not-managed-file",
      title: "TEXT document -> 400",
      path: `${path}/doc_docdone/file-download-url`,
    },
    {
      ...base,
      name: "not-found",
      title: "unknown document -> 404",
      path: `${path}/doc_docmissing/file-download-url`,
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases("POST", "/documents/doc_docfile/file-download-url"),
  ],
};
