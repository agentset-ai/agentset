import type { OperationCases } from "../types";
import { cursorFor, docCreatedAt } from "../world";
import { namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/documents`;
const base = { method: "GET", path } as const;
const cursor = (id: string) => encodeURIComponent(cursorFor(id));

export const listDocuments: OperationCases = {
  op: "listDocuments",
  cases: [
    {
      ...base,
      name: "defaults",
      title: "newest first; properties always null (B-3)",
      ref: "B-3",
    },
    {
      ...base,
      name: "per-page",
      title: "perPage=3",
      path: `${path}?perPage=3`,
    },
    {
      ...base,
      name: "cursor-forward",
      title: "next page from a cursor",
      path: `${path}?perPage=2&cursor=${cursor("doc_docdeleting")}`,
    },
    {
      ...base,
      name: "cursor-backward",
      title: "backward page drops the row next to the cursor (B-7)",
      ref: "B-7",
      path: `${path}?perPage=1&cursorDirection=backward&cursor=${cursor("doc_docqueued")}`,
    },
    {
      ...base,
      name: "cursor-raw-id",
      title: "cursor carrying a raw id",
      path: `${path}?perPage=2&cursor=${encodeURIComponent(
        Buffer.from(
          `docdeleting:${docCreatedAt("docdeleting").getTime()}`,
        ).toString("base64"),
      )}`,
    },
    {
      ...base,
      name: "ingest-job-filter",
      title: "ingestJobId (prefixed) filter",
      path: `${path}?ingestJobId=job_jobdone`,
    },
    {
      ...base,
      name: "ingest-job-filter-raw",
      title: "ingestJobId (raw) filter",
      path: `${path}?ingestJobId=jobdone`,
    },
    {
      ...base,
      name: "statuses-csv",
      title: "statuses as CSV",
      path: `${path}?statuses=COMPLETED,FAILED&order=asc`,
    },
    {
      ...base,
      name: "statuses-repeated",
      title: "repeated keys: last one wins (B-10)",
      ref: "B-10",
      path: `${path}?statuses=COMPLETED&statuses=FAILED`,
    },
    {
      ...base,
      name: "statuses-invalid",
      title: "unknown status -> 422",
      path: `${path}?statuses=NOPE`,
    },
    {
      ...base,
      name: "invalid-cursor",
      title: "undecodable cursor -> 500 (B-13)",
      ref: "B-13",
      path: `${path}?cursor=garbage`,
    },
    {
      ...base,
      name: "repeated-cursor",
      title: "repeated cursor: last one wins",
      path: `${path}?perPage=2&cursor=garbage&cursor=${cursor("doc_docdeleting")}`,
    },
    {
      ...base,
      name: "per-page-fraction",
      title: "non-integer perPage (B-13; accepted on Prisma 7)",
      ref: "B-13",
      path: `${path}?perPage=2.5`,
    },
    {
      ...base,
      name: "huge-bracket-key",
      title: "foo[100000]=1 is just an unknown param",
      path: `${path}?foo%5B100000%5D=1&perPage=1`,
    },
    {
      ...base,
      name: "tenant",
      title: "x-tenant-id filters to the tenant",
      headers: { "x-tenant-id": "t1" },
    },
    ...namespaceAccessCases("GET", "/documents"),
  ],
};
