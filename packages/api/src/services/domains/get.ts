import { db } from "@agentset/db/client";

/** The namespace's hosting with its custom domain; null when hosting is off. */
export const getHostingWithDomain = async ({
  namespaceId,
}: {
  namespaceId: string;
}) =>
  await db.hosting.findUnique({
    where: { namespaceId },
    select: {
      id: true,
      domain: {
        select: { id: true, slug: true, verified: true, lastChecked: true },
      },
    },
  });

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
