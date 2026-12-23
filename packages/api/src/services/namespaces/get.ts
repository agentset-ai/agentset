import type { Namespace } from "@agentset/db/types";
import { whereOf } from "@agentset/db";
import { db } from "@agentset/db/client";
import { NamespaceStatus } from "@agentset/db/enums";

/** The organization's ACTIVE namespace of `slug`, or null. */
export const getNamespaceBySlug = async ({
  organizationId,
  slug,
}: {
  organizationId: string;
  slug: string;
}): Promise<Namespace | null> =>
  (await db.query.namespace.findFirst({
    where: whereOf({ organizationId, slug, status: NamespaceStatus.ACTIVE }),
  })) ?? null;

/** Whether a namespace of the organization (any status) has `slug`. */
export const isNamespaceSlugTaken = async ({
  organizationId,
  slug,
}: {
  organizationId: string;
  slug: string;
}) =>
  !!(await db.query.namespace.findFirst({
    where: whereOf({ organizationId, slug }),
    columns: { id: true },
  }));

/** Which quick-start steps the namespace has done. */
export const getOnboardingStatus = async (
  namespace: Pick<
    Namespace,
    "organizationId" | "totalIngestJobs" | "totalPlaygroundUsage"
  >,
) => {
  // the id only: never the key column
  const apiKey = await db.query.organizationApiKey.findFirst({
    where: whereOf({ organizationId: namespace.organizationId }),
    columns: { id: true },
  });
  return {
    ingestDocuments: namespace.totalIngestJobs > 0,
    playground: namespace.totalPlaygroundUsage > 0,
    createApiKey: !!apiKey,
  };
};
