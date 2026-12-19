import type { OperationCases } from "../types";
import { ignoredBodyCases, namespaceAccessCases, NS } from "./helpers";

const path = `${NS}/ingest-jobs`;
const base = { method: "POST", path: `${path}/job_jobdone/re-ingest` } as const;

export const reIngestJob: OperationCases = {
  op: "reIngestJob",
  cases: [
    { ...base, name: "ok", title: "queues a re-ingest -> 200 {id}" },
    {
      ...base,
      name: "failed-job",
      title: "failed jobs can be re-ingested",
      path: `${path}/jobfailed/re-ingest`,
    },
    {
      ...base,
      name: "queued-job",
      title: "queued jobs can be re-ingested",
      path: `${path}/job_jobqueued/re-ingest`,
    },
    {
      ...base,
      name: "processing",
      title: "PROCESSING job -> 400",
      path: `${path}/job_jobprocessing/re-ingest`,
    },
    {
      ...base,
      name: "deleting",
      title: "QUEUED_FOR_DELETE job -> 400",
      path: `${path}/job_jobdeleting/re-ingest`,
    },
    {
      ...base,
      name: "not-found",
      title: "unknown job -> 404",
      path: `${path}/job_jobmissing/re-ingest`,
    },
    ...ignoredBodyCases(base),
    ...namespaceAccessCases("POST", "/ingest-jobs/job_jobdone/re-ingest"),
  ],
};
