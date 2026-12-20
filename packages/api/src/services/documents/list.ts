import type { z } from "zod/v4";
import { EmptyFilter } from "drizzle-orm";

import type { getDocumentsSchema } from "@agentset/api-contract/schemas/document";
import type { Document } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { opt, whereOf } from "@agentset/db/drizzle";
import { normalizeId } from "@agentset/utils";

import { getPaginationArgs } from "../pagination";

/**
 * One page of the namespace's documents (plus one row to tell whether
 * there is more; see paginateResults). No tenant: every tenant's documents.
 */
export const listDocuments = ({
  namespaceId,
  tenantId,
  query,
}: {
  namespaceId: string;
  tenantId: string | undefined;
  query: z.infer<typeof getDocumentsSchema>;
}): Promise<Document[]> => {
  const pagination = getPaginationArgs(
    query,
    { orderBy: query.orderBy, order: query.order },
    "doc_",
  );

  return drizzleDb.query.document.findMany({
    where: whereOf({
      // AND keeps the cursor's OR apart from the filters
      AND: [
        {
          tenantId: opt(tenantId),
          namespaceId,
          ingestJobId: query.ingestJobId
            ? normalizeId(query.ingestJobId, "job_")
            : EmptyFilter,
          status: query.statuses?.length ? { in: query.statuses } : EmptyFilter,
        },
        pagination.where,
      ],
    }),
    orderBy: pagination.orderBy,
    limit: pagination.limit,
  });
};
