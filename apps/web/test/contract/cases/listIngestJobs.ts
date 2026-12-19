import type { OperationCases } from "../types";
import { cursorFor } from "../world";
import { namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/ingest-jobs`;
const base = { method: "GET", path } as const;
const cursor = (id: string) => encodeURIComponent(cursorFor(id));

export const listIngestJobs: OperationCases = {
  op: "listIngestJobs",
  cases: [
    {
      ...base,
      name: "defaults",
      title: "newest first, all tenants, perPage 30",
    },
    {
      ...base,
      name: "per-page",
      title: "perPage=2 -> hasMore + cursors",
      path: `${path}?perPage=2`,
    },
    {
      ...base,
      name: "cursor-forward",
      title: "next page from a cursor",
      path: `${path}?perPage=2&cursor=${cursor("job_jobprocessing")}`,
    },
    {
      ...base,
      name: "cursor-backward",
      title: "backward page drops the row next to the cursor (B-7)",
      ref: "B-7",
      path: `${path}?perPage=2&cursorDirection=backward&cursor=${cursor("job_jobtenant")}`,
    },
    {
      ...base,
      name: "cursor-backward-short",
      title: "backward with fewer rows than perPage",
      path: `${path}?perPage=5&cursorDirection=backward&cursor=${cursor("job_jobprocessing")}`,
    },
    {
      ...base,
      name: "order-asc",
      title: "order=asc",
      path: `${path}?order=asc&perPage=3`,
    },
    {
      ...base,
      name: "statuses-csv",
      title: "statuses as CSV",
      path: `${path}?statuses=COMPLETED,FAILED`,
    },
    {
      ...base,
      name: "statuses-spaces",
      title: "CSV entries are trimmed",
      path: `${path}?statuses=%20QUEUED%20,%20FAILED%20`,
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
      name: "statuses-plus",
      title: "+ decodes to a space",
      path: `${path}?statuses=COMPLETED+`,
    },
    {
      ...base,
      name: "statuses-empty",
      title: "empty statuses = no filter",
      path: `${path}?statuses=`,
    },
    {
      ...base,
      name: "statuses-invalid",
      title: "unknown status -> 422",
      path: `${path}?statuses=NOPE`,
    },
    {
      ...base,
      name: "bracket-keys-ignored",
      title: "bracketed keys are unknown params",
      path: `${path}?cursor%5Bx%5D=1&statuses%5B%5D=FAILED`,
    },
    {
      ...base,
      name: "per-page-repeated",
      title: "repeated perPage: last one wins",
      path: `${path}?perPage=5&perPage=1`,
    },
    {
      ...base,
      name: "per-page-nan",
      title: "perPage=abc -> 422",
      path: `${path}?perPage=abc`,
    },
    {
      ...base,
      name: "per-page-zero",
      title: "perPage=0 -> 422",
      path: `${path}?perPage=0`,
    },
    {
      ...base,
      name: "per-page-too-big",
      title: "perPage=101 -> 422",
      path: `${path}?perPage=101`,
    },
    {
      ...base,
      name: "per-page-fraction",
      title: "non-integer perPage (B-13; accepted on Prisma 7)",
      ref: "B-13",
      path: `${path}?perPage=1.5`,
    },
    {
      ...base,
      name: "invalid-cursor",
      title: "undecodable cursor -> 500 (B-13)",
      ref: "B-13",
      path: `${path}?cursor=!!!`,
    },
    {
      ...base,
      name: "tenant",
      title: "x-tenant-id filters to the tenant",
      headers: { "x-tenant-id": "t1" },
    },
    {
      ...base,
      name: "no-auth-invalid-query",
      title: "auth runs before query validation",
      path: `${path}?perPage=abc`,
      auth: null,
    },
    ...namespaceAccessCases("GET", "/ingest-jobs"),
  ],
};
