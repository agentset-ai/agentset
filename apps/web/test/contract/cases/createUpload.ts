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
  path: `${NS}/uploads`,
  headers: JSON_HEADERS,
} as const;
const pdf = {
  fileName: "Quarterly Report.pdf",
  contentType: "application/pdf",
  fileSize: 1024,
};
const MB = 1024 * 1024;

export const createUpload: OperationCases = {
  op: "createUpload",
  cases: [
    {
      ...base,
      name: "ok",
      title: "presigned 1 h PUT + key -> 201",
      body: json(pdf),
    },
    {
      ...base,
      name: "long-file-name",
      title: "file name is slugged and truncated, extension kept",
      body: json({
        ...pdf,
        fileName: "A very long file name that keeps going and going.pdf",
      }),
    },
    {
      ...base,
      name: "trimmed",
      title: "fileName and contentType are trimmed",
      body: json({
        ...pdf,
        fileName: "  notes.txt  ",
        contentType: " text/plain ",
      }),
    },
    {
      ...base,
      name: "pro-large-file",
      title: "pro plan: 50 MB is fine",
      body: json({ ...pdf, fileSize: 50 * MB }),
    },
    {
      ...base,
      name: "free-too-large",
      title: "free plan over 5 MB -> 429",
      path: "/v1/namespace/nsfree/uploads",
      auth: "free",
      body: json({ ...pdf, fileSize: 6 * MB }),
    },
    {
      ...base,
      name: "over-200mb",
      title: "over 200 MiB -> 422",
      body: json({ ...pdf, fileSize: 200 * MB + 1 }),
    },
    {
      ...base,
      name: "zero-size",
      title: "fileSize 0 -> 422",
      body: json({ ...pdf, fileSize: 0 }),
    },
    {
      ...base,
      name: "bad-extension",
      title: "unsupported extension -> 422",
      body: json({ ...pdf, fileName: "malware.exe" }),
    },
    {
      ...base,
      name: "bad-content-type",
      title: "unsupported content type -> 422",
      body: json({ ...pdf, contentType: "application/x-msdownload" }),
    },
    { ...base, name: "missing-fields", title: "{} -> 422", body: "{}" },
    ...malformedBodyCases(base),
    ...namespaceAccessCases("POST", "/uploads", json(pdf)),
  ],
};
