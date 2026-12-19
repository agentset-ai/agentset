import type { OperationCases } from "../types";
import { namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/ingest-jobs`;
const base = { method: "GET" } as const;

export const getIngestJobInfo: OperationCases = {
  op: "getIngestJobInfo",
  cases: [
    {
      ...base,
      name: "ok",
      title: "job_-prefixed id -> 200",
      path: `${path}/job_jobdone`,
    },
    { ...base, name: "raw-id", title: "raw id", path: `${path}/jobdone` },
    {
      ...base,
      name: "failed",
      title: "failed job shows its error",
      path: `${path}/job_jobfailed`,
    },
    {
      ...base,
      name: "tenant-ignored",
      title: "tenant header doesn't filter reads by id",
      path: `${path}/job_jobtenant`,
      headers: { "x-tenant-id": "t2" },
    },
    {
      ...base,
      name: "not-found",
      title: "unknown job -> 404",
      path: `${path}/job_jobmissing`,
    },
    {
      ...base,
      name: "other-namespace-job",
      title: "job of another namespace -> 404",
      path: `${path}/job_jobother`,
    },
    {
      ...base,
      name: "empty-id",
      title: "id that is only the prefix -> 400",
      path: `${path}/job_`,
    },
    ...namespaceAccessCases("GET", "/ingest-jobs/job_jobdone"),
  ],
};
