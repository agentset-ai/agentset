import type { Namespace } from "@agentset/db/types";
import { db } from "@agentset/db/client";
import { NamespaceStatus } from "@agentset/db/enums";

/** The organization's ACTIVE namespace of `slug`, or null. */
export const getNamespaceBySlug = ({
  organizationId,
  slug,
}: {
  organizationId: string;
  slug: string;
}): Promise<Namespace | null> =>
  db.namespace.findFirst({
    where: { organizationId, slug, status: NamespaceStatus.ACTIVE },
  });

/** Whether a namespace of the organization (any status) has `slug`. */
export const isNamespaceSlugTaken = async ({
  organizationId,
  slug,
}: {
  organizationId: string;
  slug: string;
}) =>
  !!(await db.namespace.findUnique({
    where: { organizationId_slug: { organizationId, slug } },
    select: { id: true },
  }));

/** Which quick-start steps the namespace has done. */
export const getOnboardingStatus = async (
  namespace: Pick<
    Namespace,
    "organizationId" | "totalIngestJobs" | "totalPlaygroundUsage"
  >,
) => {
  const apiKey = await db.organizationApiKey.findFirst({
    where: { organizationId: namespace.organizationId },
    select: { id: true },
  });
  return {
    ingestDocuments: namespace.totalIngestJobs > 0,
    playground: namespace.totalPlaygroundUsage > 0,
    createApiKey: !!apiKey,
  };
};
