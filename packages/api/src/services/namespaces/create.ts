import { eq } from "drizzle-orm";

import type {
  CreateVectorStoreConfig,
  EmbeddingConfig,
} from "@agentset/validation";
import { drizzleDb } from "@agentset/db/client";
import {
  firstOrThrow,
  increment,
  namespace as namespaceTable,
  organization as organizationTable,
  updateOrThrow,
} from "@agentset/db/drizzle";
import { isEuRegion } from "@agentset/utils";
import {
  BYO_VECTOR_STORE_REQUIRED_MESSAGE,
  getEmbeddingRegionIssue,
  getVectorStoreRegionIssue,
} from "@agentset/validation";

import { AgentsetApiError } from "../../errors";
import { isUniqueViolation } from "../unique-violation";

// EU namespaces must bring their own vector store
const getEuNamespaceConfig = ({
  embeddingConfig,
  vectorStoreConfig,
}: {
  embeddingConfig?: EmbeddingConfig;
  vectorStoreConfig?: CreateVectorStoreConfig;
}) => {
  const issue = !vectorStoreConfig
    ? BYO_VECTOR_STORE_REQUIRED_MESSAGE
    : (getVectorStoreRegionIssue(vectorStoreConfig)?.message ??
      (embeddingConfig && getEmbeddingRegionIssue(embeddingConfig)));

  if (issue) {
    throw new AgentsetApiError({ code: "bad_request", message: issue });
  }

  return { embeddingConfig, vectorStoreConfig };
};

/**
 * The namespace row. EU re-checks the configs server-side and saves them.
 * On US, API keys keep B-6 (name and slug only); `dashboard` callers
 * (sessions, RT-C2) save the configs on both regions and count the
 * namespace in the organization's `totalNamespaces`, in one transaction.
 */
export const createNamespace = async ({
  name,
  organizationId,
  slug,
  embeddingConfig,
  vectorStoreConfig,
  dashboard = false,
}: {
  name: string;
  slug: string;
  organizationId: string;
  embeddingConfig?: EmbeddingConfig;
  vectorStoreConfig?: CreateVectorStoreConfig;
  dashboard?: boolean;
}) => {
  const configs = isEuRegion
    ? getEuNamespaceConfig({ embeddingConfig, vectorStoreConfig })
    : dashboard
      ? { embeddingConfig, vectorStoreConfig }
      : {};
  const values = { name, slug, organizationId, ...configs };

  try {
    if (!dashboard) {
      return firstOrThrow(
        (await drizzleDb.insert(namespaceTable).values(values).returning())[0],
      );
    }
    return await drizzleDb.transaction(async (tx) => {
      const namespace = firstOrThrow(
        (await tx.insert(namespaceTable).values(values).returning())[0],
      );
      await updateOrThrow(
        tx
          .update(organizationTable)
          .set({
            totalNamespaces: increment(organizationTable.totalNamespaces),
          })
          .where(eq(organizationTable.id, organizationId))
          .returning({ id: organizationTable.id }),
        "Organization not found",
      );
      return namespace;
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new AgentsetApiError({
        code: "conflict",
        message: `The slug "${slug}" is already in use.`,
      });
    }
    throw error;
  }
};
