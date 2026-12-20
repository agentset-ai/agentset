import { db } from "@agentset/db/client";

/** The label of the key made with the organization (the API examples use it). */
export const DEFAULT_API_KEY_LABEL = "Default API Key";

/** The organization's keys, never the key itself. */
export const listApiKeys = async ({
  organizationId,
}: {
  organizationId: string;
}) =>
  await db.organizationApiKey.findMany({
    where: { organizationId },
    omit: { key: true },
  });

/** The organization's default key (the raw secret), or null. */
export const getDefaultApiKey = async ({
  organizationId,
}: {
  organizationId: string;
}) => {
  const apiKey = await db.organizationApiKey.findFirst({
    where: { organizationId, label: DEFAULT_API_KEY_LABEL },
    select: { key: true },
  });
  return apiKey?.key ?? null;
};
