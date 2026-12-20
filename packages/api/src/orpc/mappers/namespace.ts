import type { Namespace } from "@agentset/db";
import { prefixId } from "@agentset/utils";

import { maskNamespaceSecrets } from "../../services/namespaces/mask";

/**
 * A namespace as the public procedures return it (the contract's output
 * schema keeps the documented fields), configs in display form (decision
 * S-4). The `apiKey` keys stay, so SDK models still parse the configs.
 */
export const toNamespaceOutput = <T extends Namespace>(namespace: T): T =>
  maskNamespaceSecrets({
    ...namespace,
    id: prefixId(namespace.id, "ns_"),
    organizationId: prefixId(namespace.organizationId, "org_"),
  });
