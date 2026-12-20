import type { Hosting } from "@agentset/db";
import { prefixId } from "@agentset/utils";

/**
 * A hosting configuration as the public procedures return it: prefixed
 * namespace id (the contract's output schema drops `id` and `domain`).
 */
export const toHostingOutput = <T extends Hosting>(hosting: T): T => ({
  ...hosting,
  namespaceId: prefixId(hosting.namespaceId, "ns_"),
});
