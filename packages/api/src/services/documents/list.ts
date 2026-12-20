import type { z } from "zod/v4";

import type { getDocumentsSchema } from "@agentset/api-contract/schemas/document";
import type { Document } from "@agentset/db/types";
import { db } from "@agentset/db/client";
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
  const { where, ...paginationArgs } = getPaginationArgs(
    query,
    { orderBy: query.orderBy, order: query.order },
    "doc_",
  );

  return db.document.findMany({
    where: {
      ...(tenantId !== undefined && { tenantId }),
      namespaceId,
      ...(query.ingestJobId && {
        ingestJobId: normalizeId(query.ingestJobId, "job_"),
      }),
      ...(query.statuses &&
        query.statuses.length > 0 && { status: { in: query.statuses } }),
      ...where,
    },
    ...paginationArgs,
  });
};
