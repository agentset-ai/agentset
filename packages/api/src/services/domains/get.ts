import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

/** The namespace's hosting with its custom domain; null when hosting is off. */
export const getHostingWithDomain = async ({
  namespaceId,
}: {
  namespaceId: string;
}) =>
  (await drizzleDb.query.hosting.findFirst({
    where: whereOf({ namespaceId }),
    columns: { id: true },
    with: {
      domain: {
        columns: { id: true, slug: true, verified: true, lastChecked: true },
      },
    },
  })) ?? null;

/** I22: the custom domain of the namespace's hosting, or null. */
export const getNamespaceDomain = async ({
  namespaceId,
}: {
  namespaceId: string;
}) => {
  const hosting = await getHostingWithDomain({ namespaceId });
  if (!hosting?.domain) return null;
  const { slug, verified, lastChecked } = hosting.domain;
  return { slug, verified, lastChecked };
};
