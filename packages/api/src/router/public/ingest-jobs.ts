import { IngestJobSchema } from "@agentset/api-contract/schemas/ingest-job";
import { IngestJobStatus } from "@agentset/db";
import { isFreePlan } from "@agentset/stripe/plans";
import { normalizeId, prefixId } from "@agentset/utils";

import { AgentsetApiError } from "../../errors";
import { pub } from "../../orpc/base";
import { toIngestJobOutput } from "../../orpc/mappers/ingest-job";
import { scopedNamespace } from "../../orpc/middleware/namespace";
import { createIngestJob } from "../../services/ingest-jobs/create";
import { deleteIngestJob } from "../../services/ingest-jobs/delete";
import {
  getIngestJob,
  getIngestJobStatus,
} from "../../services/ingest-jobs/get";
import { listIngestJobs } from "../../services/ingest-jobs/list";
import { reIngestJob } from "../../services/ingest-jobs/re-ingest";
import { paginateResults } from "../../services/pagination";
import { isUniqueViolation } from "../../services/unique-violation";

/** The raw job id of `{jobId}`; 400 when it is only the prefix. */
const jobIdOf = (input: { jobId: string }) => {
  const jobId = normalizeId(input.jobId, "job_");
  if (!jobId) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Invalid job id",
    });
  }
  return jobId;
};

const notFound = () =>
  new AgentsetApiError({ code: "not_found", message: "Ingest job not found" });

const isBeingDeleted = (status: IngestJobStatus) =>
  status === IngestJobStatus.QUEUED_FOR_DELETE ||
  status === IngestJobStatus.DELETING;

/**
 * P9: newest first by default; `statuses` takes the last value of a
 * repeated key until L2-08 (B-10). `x-tenant-id` filters, none = all.
 */
const list = pub.ingestJobs.list.handler(async ({ input, context }) => {
  const jobs = await listIngestJobs({
    namespaceId: scopedNamespace(context).id,
    tenantId: context.tenantId,
    query: input,
  });
  // parsed one by one, as legacy: a bad row's 422 names the field, not its index
  const { records, pagination } = paginateResults(
    input,
    jobs.map((job) => IngestJobSchema.parse(toIngestJobOutput(job, context))),
  );
  return { data: records, pagination };
});

/**
 * P10. A free organization at its pages limit gets the 429 before the body
 * is read (`legacy.preValidation`, RT-C7); accurate mode needs a paid plan.
 */
const create = pub.ingestJobs.create.handler(async ({ input, context }) => {
  const { namespaceId: _namespaceId, ...body } = input;
  const { organization } = context;

  if (isFreePlan(organization.plan) && body.config?.mode === "accurate") {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Accurate mode requires a pro subscription.",
    });
  }

  try {
    const job = await createIngestJob({
      data: body,
      organizationId: organization.id,
      namespaceId: scopedNamespace(context).id,
      tenantId: context.tenantId,
      plan: organization.plan,
    });
    return toIngestJobOutput(job, context);
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AgentsetApiError({
        code: "conflict",
        message: `The external ID "${body.externalId}" is already in use.`,
      });
    }
    if (error instanceof Error && error.message === "INVALID_PAYLOAD") {
      throw new AgentsetApiError({
        code: "bad_request",
        message: "Invalid payload",
      });
    }
    if (error instanceof Error && error.message === "FILE_NOT_FOUND") {
      throw new AgentsetApiError({
        code: "bad_request",
        message: "File not found",
      });
    }
    throw error;
  }
});

/** P11: any tenant's job of the namespace. */
const get = pub.ingestJobs.get.handler(async ({ input, context }) => {
  const job = await getIngestJob({
    jobId: jobIdOf(input),
    namespaceId: scopedNamespace(context).id,
  });
  if (!job) throw notFound();
  return toIngestJobOutput(job, context);
});

/**
 * P12: queues the deletion and answers 200 with the job (B-2: the spec
 * keeps 204 until L2-10). The body is ignored.
 */
const del = pub.ingestJobs.delete.handler(async ({ input, context }) => {
  const namespace = scopedNamespace(context);
  const job = await getIngestJobStatus({
    jobId: jobIdOf(input),
    namespaceId: namespace.id,
  });
  if (!job) throw notFound();
  if (isBeingDeleted(job.status)) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Ingest job is already being deleted",
    });
  }

  const deleted = await deleteIngestJob({
    jobId: job.id,
    organizationId: namespace.organizationId,
  });
  return toIngestJobOutput(deleted, context);
});

/**
 * P13: the body is ignored (TS SDK 1.9.1 sends one). Emits
 * `ingest_job.queued_for_resync` for every principal (RT-C11).
 */
const reIngest = pub.ingestJobs.reIngest.handler(async ({ input, context }) => {
  const namespace = scopedNamespace(context);
  const job = await getIngestJobStatus({
    jobId: jobIdOf(input),
    namespaceId: namespace.id,
  });
  if (!job) throw notFound();
  if (isBeingDeleted(job.status)) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Ingest job is being deleted",
    });
  }
  if (
    job.status === IngestJobStatus.PRE_PROCESSING ||
    job.status === IngestJobStatus.PROCESSING
  ) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Ingest job is already being processed",
    });
  }

  await reIngestJob({
    jobId: job.id,
    organizationId: namespace.organizationId,
    plan: context.organization.plan,
  });
  return { id: prefixId(job.id, "job_") };
});

export const ingestJobs = {
  list,
  create,
  get,
  delete: del,
  reIngest,
};
