import type { Namespace } from "@agentset/db";
import { prefixId } from "@agentset/utils";

import type { Viewer } from "../context";
import { maskNamespaceSecrets } from "../../services/namespaces/mask";

/**
 * A namespace as the public procedures return it (the contract's output
 * schema keeps the documented fields). Provider credentials are masked for
 * session callers, always (S-4); API keys see them until L2-09.
 */
export const toNamespaceOutput = <T extends Namespace>(
  namespace: T,
  viewer: Viewer,
): T => {
  const output = {
    ...namespace,
    id: prefixId(namespace.id, "ns_"),
    organizationId: prefixId(namespace.organizationId, "org_"),
  };
  return viewer.principal.kind === "session"
    ? maskNamespaceSecrets(output)
    : output;
};
