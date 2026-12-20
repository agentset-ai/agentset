import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  arrayAppend,
  ingestJob as ingestJobTable,
  updateOrThrow,
} from "@agentset/db/drizzle";
import { IngestJobStatus } from "@agentset/db/enums";
import { triggerReIngestJob } from "@agentset/jobs";

import { emitIngestJobWebhook } from "../../webhook/emit";

/**
 * Queues the job's re-ingest run, marks it QUEUED_FOR_RESYNC and emits
 * `ingest_job.queued_for_resync` for every caller (RT-C11; only the
 * dashboard emitted it before L2-09). A missing job → 404 (NotFoundError).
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

  const job = await updateOrThrow(
    drizzleDb
      .update(ingestJobTable)
      .set({
        status: IngestJobStatus.QUEUED_FOR_RESYNC,
        queuedAt: new Date(),
        workflowRunsIds: arrayAppend(ingestJobTable.workflowRunsIds, handle.id),
      })
      .where(eq(ingestJobTable.id, jobId))
      .returning({
        id: ingestJobTable.id,
        name: ingestJobTable.name,
        namespaceId: ingestJobTable.namespaceId,
        status: ingestJobTable.status,
        error: ingestJobTable.error,
        createdAt: ingestJobTable.createdAt,
        updatedAt: ingestJobTable.updatedAt,
      }),
    "Ingest job not found",
  );

  waitUntil(
    emitIngestJobWebhook({
      trigger: "ingest_job.queued_for_resync",
      ingestJob: { ...job, organizationId },
    }),
  );
};
