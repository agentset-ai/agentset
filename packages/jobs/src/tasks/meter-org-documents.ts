import { schemaTask } from "@trigger.dev/sdk";

import { whereOf } from "@agentset/db/drizzle";
import { DocumentStatus } from "@agentset/db/enums";
import {
  createMeterEventSessionToken,
  meterDocumentsPages,
} from "@agentset/stripe";
import { isFreePlan } from "@agentset/stripe/plans";

import { getDrizzle } from "../db";
import { sanitizeRunErrors } from "../errors";
import {
  METER_ORG_DOCUMENTS_JOB_ID,
  meterOrgDocumentsBodySchema,
} from "../schema";

const BATCH_SIZE = 100; // stripe has a limit of 100 events per request

interface Cursor {
  id: string;
  createdAt: Date;
}

export const meterOrgDocuments = schemaTask({
  id: METER_ORG_DOCUMENTS_JOB_ID,
  maxDuration: 1800, // 30 minutes
  queue: {
    concurrencyLimit: 50,
  },
  schema: meterOrgDocumentsBodySchema,
  run: sanitizeRunErrors(async ({ organizationId }) => {
    const db = getDrizzle();

    // Get organization configuration
    const organization = await db.query.organization.findFirst({
      where: whereOf({ id: organizationId }),
      columns: {
        id: true,
        stripeId: true,
        plan: true,
      },
    });

    if (!organization) {
      throw new Error("Organization not found");
    }

    const stripeCustomerId = organization.stripeId;
    if (isFreePlan(organization.plan) || !stripeCustomerId) {
      // Not a pro plan or no stripe id, so we don't need to meter anything
      return {
        organizationId,
        metered: false,
        reason: "Not a pro plan or no Stripe customer ID",
      };
    }

    const namespaces = await db.query.namespace.findMany({
      where: whereOf({ organizationId }),
      columns: { id: true },
    });

    // Get all documents for the organization
    let totalDocumentsProcessed = 0;
    let totalPagesProcessed = 0;
    const token = await createMeterEventSessionToken();

    // keyset pagination, newest first: (createdAt, id) below the cursor
    const documentsPage = (namespaceId: string, cursor: Cursor | null) =>
      db.query.document.findMany({
        where: whereOf({
          namespaceId,
          status: { notIn: [DocumentStatus.DELETING, DocumentStatus.FAILED] },
          totalPages: { gt: 0 },
          ...(cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  {
                    createdAt: { eq: cursor.createdAt },
                    id: { lt: cursor.id },
                  },
                ],
              }
            : {}),
        }),
        orderBy: { createdAt: "desc", id: "desc" },
        columns: { id: true, totalPages: true, createdAt: true },
        limit: BATCH_SIZE + 1,
      });

    for (const namespace of namespaces) {
      let cursor: Cursor | null = null;

      do {
        const documents = await documentsPage(namespace.id, cursor);

        const hasMore = documents.length > BATCH_SIZE;
        const items = hasMore ? documents.slice(0, BATCH_SIZE) : documents;
        const last = items.at(-1);

        if (hasMore && last) {
          cursor = { id: last.id, createdAt: last.createdAt };
        } else {
          cursor = null;
        }

        if (items.length > 0) {
          await meterDocumentsPages({
            documents: items.map((document) => ({
              id: document.id,
              totalPages: document.totalPages,
            })),
            stripeCustomerId,
            token,
          });

          totalDocumentsProcessed += items.length;
          totalPagesProcessed += items.reduce(
            (acc, document) => acc + document.totalPages,
            0,
          );
        }
      } while (cursor);
    }

    if (totalDocumentsProcessed === 0) {
      return {
        organizationId,
        metered: false,
        reason: "No documents to meter",
        documentsProcessed: 0,
      };
    }

    return {
      organizationId,
      metered: true,
      stripeCustomerId,
      documentsProcessed: totalDocumentsProcessed,
      pagesProcessed: totalPagesProcessed,
    };
  }),
});
