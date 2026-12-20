import type { Namespace } from "@agentset/db/types";
import { prefixId } from "@agentset/utils";

import { maskNamespaceSecrets } from "../../services/namespaces/mask";

/**
 * A namespace as the public procedures return it (the contract's output
 * schema keeps the documented fields). Provider credentials are masked for
 * every principal (S-4): sessions always, API keys since L2-09 (PO Q3). The
 * `apiKey` keys stay, masked, so SDK models still parse the configs.
 */
export const toNamespaceOutput = <T extends Namespace>(namespace: T): T =>
  maskNamespaceSecrets({
    ...namespace,
    id: prefixId(namespace.id, "ns_"),
    organizationId: prefixId(namespace.organizationId, "org_"),
  });

/**
 * A namespace as the dashboard lists and shows it (RT-C1): the public
 * fields (prefixed ids, masked configs) and the stats the pages read.
 */
export const toDashboardNamespace = (namespace: Namespace) => {
  const {
    id,
    name,
    slug,
    organizationId,
    createdAt,
    embeddingConfig,
    vectorStoreConfig,
  } = toNamespaceOutput(namespace);
  return {
    id,
    name,
    slug,
    organizationId,
    createdAt,
    embeddingConfig,
    vectorStoreConfig,
    demoId: namespace.demoId,
    totalIngestJobs: namespace.totalIngestJobs,
    totalDocuments: namespace.totalDocuments,
    totalPages: namespace.totalPages,
    totalPlaygroundUsage: namespace.totalPlaygroundUsage,
  };
};

export type DashboardNamespace = ReturnType<typeof toDashboardNamespace>;
