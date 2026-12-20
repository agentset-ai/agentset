import { db } from "@agentset/db/client";

import { expireApiKeys } from "../../api-key";
import { AgentsetApiError } from "../../errors";

/**
 * Deletes the organization's key `id` (another organization's → 404, S-1).
 * The next request with the key fails auth (K4): its cache entry goes
 * first, and if Redis doesn't take that the key is kept for a retry.
 */
export const deleteApiKey = async ({
  id,
  organizationId,
}: {
  id: string;
  organizationId: string;
}) => {
  const apiKey = await db.organizationApiKey.findFirst({
    where: { id, organizationId },
    select: { id: true, key: true },
  });
  if (!apiKey) {
    throw new AgentsetApiError({
      code: "not_found",
      message: "API key not found",
    });
  }

  if (!(await expireApiKeys([apiKey.key]))) {
    throw new AgentsetApiError({
      code: "internal_server_error",
      message: "Failed to delete the API key",
    });
  }

  await db.organizationApiKey.delete({ where: { id: apiKey.id } });
};
