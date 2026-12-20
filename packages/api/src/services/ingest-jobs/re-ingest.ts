import { waitUntil } from "@vercel/functions";

import { db } from "@agentset/db/client";
import { IngestJobStatus } from "@agentset/db/enums";
import { triggerReIngestJob } from "@agentset/jobs";

import { emitIngestJobWebhook } from "../../webhook/emit";

/**
 * Queues the job's re-ingest run, marks it QUEUED_FOR_RESYNC and emits
 * `ingest_job.queued_for_resync` for every caller (RT-C11; only the
 * dashboard emitted it before L2-09).
 */
export const reIngestJob = async ({
  jobId,
  organizationId,
  plan,
}: {
  jobId: string;
  organizationId: string;
  plan: string;
}) => {
  const handle = await triggerReIngestJob({ jobId }, plan);

  const job = await db.ingestJob.update({
    where: { id: jobId },
    data: {
      status: IngestJobStatus.QUEUED_FOR_RESYNC,
      queuedAt: new Date(),
      workflowRunsIds: { push: handle.id },
    },
    select: {
      id: true,
      name: true,
      namespaceId: true,
      status: true,
      error: true,
      createdAt: true,
      updatedAt: true,
    },
  });

  waitUntil(
    emitIngestJobWebhook({
      trigger: "ingest_job.queued_for_resync",
      ingestJob: { ...job, organizationId },
    }),
  );
};
