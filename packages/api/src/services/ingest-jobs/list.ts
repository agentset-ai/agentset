import type { z } from "zod/v4";

import type { getIngestionJobsSchema } from "@agentset/api-contract/schemas/ingest-job";
import type { IngestJob } from "@agentset/db/types";
import { db } from "@agentset/db/client";

import { getPaginationArgs } from "../pagination";

/**
 * One page of the namespace's ingest jobs (plus one row to tell whether
 * there is more; see paginateResults). No tenant: every tenant's jobs.
 */
export const listIngestJobs = ({
  namespaceId,
  tenantId,
  query,
}: {
  namespaceId: string;
  tenantId: string | undefined;
  query: z.infer<typeof getIngestionJobsSchema>;
}): Promise<IngestJob[]> => {
  const { where, ...paginationArgs } = getPaginationArgs(
    query,
    { orderBy: query.orderBy, order: query.order },
    "job_",
  );

  return db.ingestJob.findMany({
    where: {
      namespaceId,
      ...(tenantId !== undefined && { tenantId }),
      ...(query.statuses &&
        query.statuses.length > 0 && { status: { in: query.statuses } }),
      ...where,
    },
    ...paginationArgs,
  });
};
