import type { SQL, SQLWrapper } from "drizzle-orm";
import { eq } from "drizzle-orm";

import type { DbOrTx } from "@agentset/db/drizzle";
import {
  increment,
  namespace as namespaceTable,
  organization as organizationTable,
  updateOrThrow,
} from "@agentset/db/drizzle";

type NamespaceCounter = "totalDocuments" | "totalIngestJobs" | "totalPages";
type OrganizationCounter =
  NamespaceCounter | "totalNamespaces" | "deletedPages";

type Deltas<TCounter extends string> = Partial<Record<TCounter, number>>;

const increments = <TCounter extends string>(
  table: Record<TCounter, SQLWrapper>,
  deltas: Deltas<TCounter>,
) => {
  const values: Partial<Record<TCounter, SQL<number>>> = {};
  for (const [counter, by] of Object.entries(deltas) as [
    TCounter,
    number | undefined,
  ][]) {
    if (by !== undefined) values[counter] = increment(table[counter], by);
  }
  return values;
};

/**
 * Adds the deltas to a namespace's counters (a negative delta subtracts):
 * Prisma's `{ increment }` / `{ decrement }` data. A missing namespace throws
 * NotFoundError like Prisma's P2025 did, so a surrounding transaction rolls
 * back.
 */
export const updateNamespaceCounters = (
  db: DbOrTx,
  namespaceId: string,
  deltas: Deltas<NamespaceCounter>,
) =>
  updateOrThrow(
    db
      .update(namespaceTable)
      .set(increments(namespaceTable, deltas))
      .where(eq(namespaceTable.id, namespaceId))
      .returning({ id: namespaceTable.id }),
    "Namespace not found",
  );

/** `updateNamespaceCounters` for an organization. */
export const updateOrganizationCounters = (
  db: DbOrTx,
  organizationId: string,
  deltas: Deltas<OrganizationCounter>,
) =>
  updateOrThrow(
    db
      .update(organizationTable)
      .set(increments(organizationTable, deltas))
      .where(eq(organizationTable.id, organizationId))
      .returning({ id: organizationTable.id }),
    "Organization not found",
  );
