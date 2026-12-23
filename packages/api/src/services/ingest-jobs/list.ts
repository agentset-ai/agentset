import type { z } from "zod/v4";
import { EmptyFilter } from "drizzle-orm";

import type { getIngestionJobsSchema } from "@agentset/api-contract/schemas/ingest-job";
import type { IngestJob } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { opt, whereOf } from "@agentset/db/drizzle";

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
  const pagination = getPaginationArgs(
    query,
    { orderBy: query.orderBy, order: query.order },
    "job_",
  );

  return drizzleDb.query.ingestJob.findMany({
    where: whereOf({
      // AND keeps the cursor's OR apart from the filters
      AND: [
        {
          namespaceId,
          tenantId: opt(tenantId),
          status: query.statuses?.length ? { in: query.statuses } : EmptyFilter,
        },
        pagination.where,
      ],
    }),
    orderBy: pagination.orderBy,
    limit: pagination.limit,
  });
};
