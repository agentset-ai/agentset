import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  arrayAppend,
  ingestJob as ingestJobTable,
  updateOrThrow,
} from "@agentset/db/drizzle";
import { IngestJobStatus } from "@agentset/db/enums";
import { triggerDeleteIngestJob } from "@agentset/jobs";

import { emitIngestJobWebhook } from "../../webhook/emit";

/** A missing job (a race with its deletion) → 404 (NotFoundError). */
export const deleteIngestJob = async ({
  jobId,
  organizationId,
}: {
  jobId: string;
  organizationId: string;
}) => {
  const job = await updateOrThrow(
    drizzleDb
      .update(ingestJobTable)
      .set({ status: IngestJobStatus.QUEUED_FOR_DELETE })
      .where(eq(ingestJobTable.id, jobId))
      .returning(),
    "Ingest job not found",
  );

  const handle = await triggerDeleteIngestJob({
    jobId: job.id,
  });

  await updateOrThrow(
    drizzleDb
      .update(ingestJobTable)
      .set({
        workflowRunsIds: arrayAppend(ingestJobTable.workflowRunsIds, handle.id),
      })
      .where(eq(ingestJobTable.id, job.id))
      .returning({ id: ingestJobTable.id }),
    "Ingest job not found",
  );

  // Emit ingest_job.queued_for_deletion webhook
  waitUntil(
    emitIngestJobWebhook({
      trigger: "ingest_job.queued_for_deletion",
      ingestJob: {
        ...job,
        organizationId,
      },
    }),
  );

  return job;
};
