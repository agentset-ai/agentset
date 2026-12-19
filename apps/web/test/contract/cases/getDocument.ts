import type { OperationCases } from "../types";
import { namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/documents`;
const base = { method: "GET" } as const;

export const getDocument: OperationCases = {
  op: "getDocument",
  cases: [
    {
      ...base,
      name: "ok",
      title: "doc_-prefixed id; properties null (B-3)",
      ref: "B-3",
      path: `${path}/doc_docdone`,
    },
    { ...base, name: "raw-id", title: "raw id", path: `${path}/docdone` },
    {
      ...base,
      name: "managed-file",
      title: "managed file source",
      path: `${path}/doc_docfile`,
    },
    {
      ...base,
      name: "failed",
      title: "failed document",
      path: `${path}/doc_docfailed`,
    },
    {
      ...base,
      name: "tenant-ignored",
      title: "tenant header doesn't filter reads by id",
      path: `${path}/doc_doctenant`,
      headers: { "x-tenant-id": "t2" },
    },
    {
      ...base,
      name: "not-found",
      title: "unknown document -> 404",
      path: `${path}/doc_docmissing`,
    },
    {
      ...base,
      name: "other-namespace-document",
      title: "document of another namespace -> 404",
      path: `${path}/doc_docother`,
    },
    {
      ...base,
      name: "empty-id",
      title: "id that is only the prefix -> 400",
      path: `${path}/doc_`,
    },
    ...namespaceAccessCases("GET", "/documents/doc_docdone"),
  ],
};
