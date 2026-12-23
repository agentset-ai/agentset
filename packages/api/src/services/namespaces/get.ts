import type { Namespace } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
import { NamespaceStatus } from "@agentset/db/enums";

/** The organization's ACTIVE namespace of `slug`, or null. */
export const getNamespaceBySlug = async ({
  organizationId,
  slug,
}: {
  organizationId: string;
  slug: string;
}): Promise<Namespace | null> =>
  (await drizzleDb.query.namespace.findFirst({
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
  !!(await drizzleDb.query.namespace.findFirst({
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
  const apiKey = await drizzleDb.query.organizationApiKey.findFirst({
    where: whereOf({ organizationId: namespace.organizationId }),
    columns: { id: true },
  });
  return {
    ingestDocuments: namespace.totalIngestJobs > 0,
    playground: namespace.totalPlaygroundUsage > 0,
    createApiKey: !!apiKey,
  };
};
