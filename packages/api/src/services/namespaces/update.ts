import type { Namespace } from "@agentset/db/types";
import { db } from "@agentset/db/client";

import { AgentsetApiError } from "../../errors";
import { isUniqueViolation } from "../unique-violation";
import { expireNamespaceCache } from "./cache";

/**
 * Renames the namespace and/or changes its slug; empty values change
 * nothing. A slug taken in the organization → 409.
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
    const updated = await db.namespace.update({
      where: { id: namespace.id },
      data: {
        ...(name && { name }),
        ...(slug && { slug }),
      },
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
