import type { PublicHosting } from "@/contexts/hosting-context";

import type { Hosting } from "@agentset/db/types";

export const toPublicHosting = (hosting: Hosting): PublicHosting => ({
  namespaceId: hosting.namespaceId,
  title: hosting.title,
  logo: hosting.logo,
  welcomeMessage: hosting.welcomeMessage,
  // a NULL text[] reads as [] (as Prisma reads it)
  exampleQuestions: hosting.exampleQuestions ?? [],
  exampleSearchQueries: hosting.exampleSearchQueries ?? [],
  searchEnabled: hosting.searchEnabled,
  citationMetadataPath: hosting.citationMetadataPath,
});
