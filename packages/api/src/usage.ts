import { waitUntil } from "@vercel/functions";
import { eq, inArray } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  increment,
  namespace as namespaceTable,
  organization as organizationTable,
  updateOrThrow,
} from "@agentset/db/drizzle";

/**
 * `queries` searches against the namespace's organization, after the
 * response. One statement; the namespace row stays as it is (as with
 * Prisma's nested update). A missing namespace fails in the background.
 */
export const incrementSearchUsage = (namespaceId: string, queries: number) => {
  waitUntil(
    (async () => {
      await updateOrThrow(
        drizzleDb
          .update(organizationTable)
          .set({
            searchUsage: increment(organizationTable.searchUsage, queries),
          })
          .where(
            inArray(
              organizationTable.id,
              drizzleDb
                .select({ id: namespaceTable.organizationId })
                .from(namespaceTable)
                .where(eq(namespaceTable.id, namespaceId)),
            ),
          )
          .returning({ id: organizationTable.id }),
        "Namespace not found",
      );
    })(),
  );
};

/**
 * A playground chat, after the response: one more run on the namespace
 * and `queries` searches against its organization, in one transaction (as
 * Prisma's nested update ran them). A missing namespace fails in the
 * background and changes nothing.
 */
export const incrementPlaygroundUsage = (
  namespaceId: string,
  queries: number,
) => {
  waitUntil(
    (async () => {
      await drizzleDb.transaction(async (tx) => {
        const { organizationId } = await updateOrThrow(
          tx
            .update(namespaceTable)
            .set({
              totalPlaygroundUsage: increment(
                namespaceTable.totalPlaygroundUsage,
              ),
            })
            .where(eq(namespaceTable.id, namespaceId))
            .returning({ organizationId: namespaceTable.organizationId }),
          "Namespace not found",
        );
        await updateOrThrow(
          tx
            .update(organizationTable)
            .set({
              searchUsage: increment(organizationTable.searchUsage, queries),
            })
            .where(eq(organizationTable.id, organizationId))
            .returning({ id: organizationTable.id }),
          "Organization not found",
        );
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
