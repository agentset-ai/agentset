import { whereOf } from "@agentset/db";
import { db } from "@agentset/db/client";

/** The namespace's hosting with its custom domain, or null. */
export const getHosting = async ({ namespaceId }: { namespaceId: string }) =>
  (await db.query.hosting.findFirst({
    where: whereOf({ namespaceId }),
    with: { domain: true },
  })) ?? null;
