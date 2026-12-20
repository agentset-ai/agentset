import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

/**
 * The hosting of a namespace as its chat and search APIs serve visitors:
 * the access rules (`hostingAuth`), retrieval settings, the namespace's
 * engine configs and the organization's search quota. Null when the
 * namespace has no hosting. A NULL access list reads as [] (as Prisma
 * reads it).
 */
export const findHostingForVisitor = async (namespaceId: string) => {
  const hosting = await drizzleDb.query.hosting.findFirst({
    where: whereOf({ namespaceId }),
    columns: {
      id: true,
      systemPrompt: true,
      searchEnabled: true,
      rerankConfig: true,
      llmConfig: true,
      topK: true,
      protected: true,
      allowedEmails: true,
      allowedEmailDomains: true,
    },
    with: {
      domain: { columns: { slug: true } },
      namespace: {
        columns: { id: true, vectorStoreConfig: true, embeddingConfig: true },
        with: {
          organization: {
            columns: { plan: true, searchUsage: true, searchLimit: true },
          },
        },
      },
    },
  });
  if (!hosting) return null;

  return {
    ...hosting,
    allowedEmails: hosting.allowedEmails ?? [],
    allowedEmailDomains: hosting.allowedEmailDomains ?? [],
  };
};

export type VisitorHosting = NonNullable<
  Awaited<ReturnType<typeof findHostingForVisitor>>
>;
