import { eq } from "drizzle-orm";

import type { Namespace } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import {
  firstOrThrow,
  namespace as namespaceTable,
  updateOrThrow,
  whereOf,
} from "@agentset/db/drizzle";

import { AgentsetApiError } from "../../errors";
import { isUniqueViolation } from "../unique-violation";
import { expireNamespaceCache } from "./cache";

const NOT_FOUND = "Namespace not found";

/**
 * The new name and/or slug. Nothing to change reads the row instead: an
 * update would still set `updatedAt` (`$onUpdate`), which Prisma's empty
 * update left as it was.
 */
const writeNamespace = async (
  id: string,
  changes: Partial<Pick<Namespace, "name" | "slug">>,
) => {
  if (Object.keys(changes).length === 0) {
    return firstOrThrow(
      await drizzleDb.query.namespace.findFirst({ where: whereOf({ id }) }),
      NOT_FOUND,
    );
  }
  return updateOrThrow(
    drizzleDb
      .update(namespaceTable)
      .set(changes)
      .where(eq(namespaceTable.id, id))
      .returning(),
    NOT_FOUND,
  );
};

/**
 * Renames the namespace and/or changes its slug; empty values change
 * nothing. A slug taken in the organization → 409; a missing namespace →
 * 404 (NotFoundError).
 */
export const updateNamespace = async ({
  namespace,
  name,
  slug,
}: {
  namespace: Pick<Namespace, "id" | "organizationId">;
  name?: string;
  slug?: string;
}) => {
  try {
    const updated = await writeNamespace(namespace.id, {
      ...(name && { name }),
      ...(slug && { slug }),
    });

    // K9: later reads by API keys see the new name and slug
    await expireNamespaceCache({
      namespaceId: namespace.id,
      organizationId: namespace.organizationId,
    });

    return updated;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AgentsetApiError({
        code: "conflict",
        message: `The slug "${slug}" is already in use.`,
      });
    }
    throw error;
  }
};
