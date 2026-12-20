import { IngestJobStatus } from "@agentset/db";
import { db } from "@agentset/db/client";
import { triggerReIngestJob } from "@agentset/jobs";

/** Queues the job's re-ingest run and marks it QUEUED_FOR_RESYNC. */
export const reIngestJob = async ({
  jobId,
  plan,
}: {
  jobId: string;
  plan: string;
}) => {
  const handle = await triggerReIngestJob({ jobId }, plan);

  await db.ingestJob.update({
    where: { id: jobId },
    data: {
      status: IngestJobStatus.QUEUED_FOR_RESYNC,
      queuedAt: new Date(),
      workflowRunsIds: { push: handle.id },
    },
    select: { id: true },
  });
};
