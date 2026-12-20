import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

/** The label of the key made with the organization (the API examples use it). */
export const DEFAULT_API_KEY_LABEL = "Default API Key";

/** The organization's keys, never the key itself. */
export const listApiKeys = async ({
  organizationId,
}: {
  organizationId: string;
}) =>
  await drizzleDb.query.organizationApiKey.findMany({
    where: whereOf({ organizationId }),
    columns: { key: false },
  });

/** The organization's default key (the raw secret), or null. */
export const getDefaultApiKey = async ({
  organizationId,
}: {
  organizationId: string;
}) => {
  const apiKey = await drizzleDb.query.organizationApiKey.findFirst({
    where: whereOf({ organizationId, label: DEFAULT_API_KEY_LABEL }),
    columns: { key: true },
  });
  return apiKey?.key ?? null;
};
