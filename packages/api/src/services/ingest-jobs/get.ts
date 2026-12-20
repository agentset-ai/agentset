import type { IngestJob } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

/** The namespace's ingest job, or null. Reads by id ignore the tenant. */
export const getIngestJob = async ({
  jobId,
  namespaceId,
}: {
  jobId: string;
  namespaceId: string;
}): Promise<IngestJob | null> =>
  (await drizzleDb.query.ingestJob.findFirst({
    where: whereOf({ id: jobId, namespaceId }),
  })) ?? null;

/** Only the id and status of the namespace's ingest job, or null. */
export const getIngestJobStatus = async ({
  jobId,
  namespaceId,
}: {
  jobId: string;
  namespaceId: string;
}): Promise<Pick<IngestJob, "id" | "status"> | null> =>
  (await drizzleDb.query.ingestJob.findFirst({
    where: whereOf({ id: jobId, namespaceId }),
    columns: { id: true, status: true },
  })) ?? null;
