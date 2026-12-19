import type { OperationCases } from "../types";
import {
  json,
  JSON_HEADERS,
  malformedBodyCases,
  namespaceAccessCases,
  NS,
} from "./helpers";

const base = {
  method: "POST",
  path: `${NS}/uploads/batch`,
  headers: JSON_HEADERS,
} as const;
const file = (fileName: string, fileSize = 1024) => ({
  fileName,
  contentType: "application/pdf",
  fileSize,
});
const MB = 1024 * 1024;

export const createBatchUpload: OperationCases = {
  op: "createBatchUpload",
  cases: [
    {
      ...base,
      name: "ok",
      title: "one presigned PUT per file, input order -> 201",
      body: json({ files: [file("a.pdf"), file("b.pdf"), file("a.pdf")] }),
    },
    {
      ...base,
      name: "no-files",
      title: "files [] -> 422",
      body: json({ files: [] }),
    },
    {
      ...base,
      name: "too-many-files",
      title: "101 files -> 422",
      body: json({
        files: Array.from({ length: 101 }, (_, i) => file(`f${i}.pdf`)),
      }),
    },
    {
      ...base,
      name: "bad-item",
      title: "nested path files[1].fileName -> 422",
      body: json({ files: [file("a.pdf"), file("b.exe")] }),
    },
    {
      ...base,
      name: "free-one-too-large",
      title: "free plan: one oversized file -> 429 naming it",
      path: "/v1/namespace/nsfree/uploads/batch",
      auth: "free",
      body: json({ files: [file("small.pdf"), file("big.pdf", 6 * MB)] }),
    },
    {
      ...base,
      name: "free-many-too-large",
      title: "free plan: several oversized files -> 429 with a count",
      path: "/v1/namespace/nsfree/uploads/batch",
      auth: "free",
      body: json({
        files: [file("big1.pdf", 6 * MB), file("big2.pdf", 7 * MB)],
      }),
    },
    ...malformedBodyCases(base),
    ...namespaceAccessCases(
      "POST",
      "/uploads/batch",
      json({ files: [file("a.pdf")] }),
    ),
  ],
};
