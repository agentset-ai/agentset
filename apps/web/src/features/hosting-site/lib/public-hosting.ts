import type { PublicHosting } from "@/contexts/hosting-context";

import type { Hosting } from "@agentset/db/browser";

export const toPublicHosting = (hosting: Hosting): PublicHosting => ({
  namespaceId: hosting.namespaceId,
  title: hosting.title,
  logo: hosting.logo,
  welcomeMessage: hosting.welcomeMessage,
  exampleQuestions: hosting.exampleQuestions,
  exampleSearchQueries: hosting.exampleSearchQueries,
  searchEnabled: hosting.searchEnabled,
  citationMetadataPath: hosting.citationMetadataPath,
});
