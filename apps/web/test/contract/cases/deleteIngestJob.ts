import type { OperationCases } from "../types";
import { ignoredBodyCases, namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/ingest-jobs`;
const base = { method: "DELETE", path: `${path}/job_jobdone` } as const;

export const deleteIngestJob: OperationCases = {
  op: "deleteIngestJob",
  cases: [
    {
      ...base,
      name: "ok",
      title: "queues the deletion -> 200 with the job (B-2), webhook",
      ref: "B-2",
    },
    {
      ...base,
      name: "already-deleting",
      title: "QUEUED_FOR_DELETE job -> 400",
      path: `${path}/job_jobdeleting`,
    },
    {
      ...base,
      name: "not-found",
      title: "unknown job -> 404",
      path: `${path}/job_jobmissing`,
    },
    {
      ...base,
      name: "empty-id",
      title: "id that is only the prefix -> 400",
      path: `${path}/job_`,
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases("DELETE", "/ingest-jobs/job_jobdone"),
  ],
};
