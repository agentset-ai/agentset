import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";

import { db, drizzleDb } from "@agentset/db/client";
import {
  increment,
  organization as organizationTable,
  updateOrThrow,
} from "@agentset/db/drizzle";

export const incrementSearchUsage = (namespaceId: string, queries: number) => {
  // track usage
  waitUntil(
    (async () => {
      await db.namespace.update({
        where: {
          id: namespaceId,
        },
        data: {
          organization: {
            update: {
              searchUsage: { increment: queries },
            },
          },
        },
      });
    })(),
  );
};

/** One search against the organization's `searchLimit`, after the response. */
export const incrementOrganizationSearchUsage = (organizationId: string) => {
  waitUntil(
    (async () => {
      await updateOrThrow(
        drizzleDb
          .update(organizationTable)
          .set({ searchUsage: increment(organizationTable.searchUsage) })
          .where(eq(organizationTable.id, organizationId))
          .returning({ id: organizationTable.id }),
        "Organization not found",
      );
    })(),
  );
};
