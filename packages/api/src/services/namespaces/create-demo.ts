import { eq } from "drizzle-orm";

import { drizzleDb } from "@agentset/db/client";
import {
  firstOrThrow,
  increment,
  namespace as namespaceTable,
  organization as organizationTable,
  updateOrThrow,
  whereOf,
} from "@agentset/db/drizzle";
import { getDemoTemplate } from "@agentset/demo";
import { triggerSeedDemoNamespace } from "@agentset/jobs";
import { REGION_FEATURES } from "@agentset/utils";

import { AgentsetApiError } from "../../errors";

/** The template's slug, or the first free `<slug>-<n>` (n ≥ 2). */
const freeSlug = async (organizationId: string, base: string) => {
  let slug = base;
  for (let suffix = 2; ; suffix += 1) {
    const existing = await drizzleDb.query.namespace.findFirst({
      where: whereOf({ organizationId, slug }),
      columns: { id: true },
    });
    if (!existing) return slug;
    slug = `${base}-${suffix}`;
  }
};

/**
 * A sample namespace from a demo template (managed configs), counted in
 * `totalNamespaces`, then the job that ingests the template's documents.
 * Not offered where the region has no demo templates.
 */
export const createDemoNamespace = async ({
  organizationId,
  plan,
  templateId,
}: {
  organizationId: string;
  plan: string;
  templateId: string;
}) => {
  if (!REGION_FEATURES.demoTemplates) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Sample namespaces aren't available in this region",
    });
  }

  const template = getDemoTemplate(templateId);
  if (!template) {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Invalid template ID",
    });
  }

  const slug = await freeSlug(organizationId, template.id);
  const namespace = await drizzleDb.transaction(async (tx) => {
    const created = firstOrThrow(
      (
        await tx
          .insert(namespaceTable)
          .values({
            name: template.name,
            slug,
            demoId: template.id,
            organizationId,
            embeddingConfig: {
              provider: "MANAGED_OPENAI",
              model: "text-embedding-3-large",
            },
            vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
          })
          .returning()
      )[0],
    );
    await updateOrThrow(
      tx
        .update(organizationTable)
        .set({ totalNamespaces: increment(organizationTable.totalNamespaces) })
        .where(eq(organizationTable.id, organizationId))
        .returning({ id: organizationTable.id }),
      "Organization not found",
    );
    return created;
  });

  await triggerSeedDemoNamespace(
    { namespaceId: namespace.id, organizationId, templateId: template.id },
    plan,
  );

  return namespace;
};
