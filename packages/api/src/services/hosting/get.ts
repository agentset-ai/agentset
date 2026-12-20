import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

/** The namespace's hosting with its custom domain, or null. */
export const getHosting = async ({ namespaceId }: { namespaceId: string }) =>
  (await drizzleDb.query.hosting.findFirst({
    where: whereOf({ namespaceId }),
    with: { domain: true },
  })) ?? null;
