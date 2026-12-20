import type { OperationCases } from "../types";
import { ignoredBodyCases, namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/documents`;
const base = { method: "DELETE", path: `${path}/doc_docdone` } as const;

export const deleteDocument: OperationCases = {
  op: "deleteDocument",
  cases: [
    {
      ...base,
      name: "ok",
      title: "queues the deletion -> 200 with the document (B-2), webhook",
      ref: "B-2",
    },
    {
      ...base,
      name: "already-deleting",
      title: "DELETING document -> 400",
      path: `${path}/doc_docdeleting`,
    },
    {
      ...base,
      name: "not-found",
      title: "unknown document -> 404",
      path: `${path}/doc_docmissing`,
    },
    {
      ...base,
      name: "empty-id",
      title: "id that is only the prefix -> 400",
      path: `${path}/doc_`,
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases("DELETE", "/documents/doc_docdone"),
  ],
};
