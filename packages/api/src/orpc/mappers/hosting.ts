import type { Hosting } from "@agentset/db/types";
import { prefixId } from "@agentset/utils";

/**
 * A hosting configuration as the public procedures return it: prefixed
 * namespace id (the contract's output schema drops `id` and `domain`) and
 * `[]` for a NULL text[] column, as Prisma reads it.
 */
export const toHostingOutput = <T extends Hosting>(hosting: T) => ({
  ...hosting,
  namespaceId: prefixId(hosting.namespaceId, "ns_"),
  exampleQuestions: hosting.exampleQuestions ?? [],
  exampleSearchQueries: hosting.exampleSearchQueries ?? [],
  allowedEmails: hosting.allowedEmails ?? [],
  allowedEmailDomains: hosting.allowedEmailDomains ?? [],
});
