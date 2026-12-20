import type { IngestJob } from "@agentset/db/types";
import { db } from "@agentset/db/client";

/** The namespace's ingest job, or null. Reads by id ignore the tenant. */
export const getIngestJob = ({
  jobId,
  namespaceId,
}: {
  jobId: string;
  namespaceId: string;
}): Promise<IngestJob | null> =>
  db.ingestJob.findUnique({
    where: { id: jobId, namespaceId },
  });

/** Only the id and status of the namespace's ingest job, or null. */
export const getIngestJobStatus = ({
  jobId,
  namespaceId,
}: {
  jobId: string;
  namespaceId: string;
}): Promise<Pick<IngestJob, "id" | "status"> | null> =>
  db.ingestJob.findUnique({
    where: { id: jobId, namespaceId },
    select: { id: true, status: true },
  });
