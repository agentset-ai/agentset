import { z } from "zod/v4";

import { AgentsetApiError } from "../../errors";
import { internal } from "../../orpc/internal";
import { toDashboardNamespace } from "../../orpc/mappers/namespace";
import { scopedNamespace } from "../../orpc/middleware/namespace";
import { createDemoNamespace } from "../../services/namespaces/create-demo";
import {
  getNamespaceBySlug,
  getOnboardingStatus,
  isNamespaceSlugTaken,
} from "../../services/namespaces/get";
import { listDashboardNamespaces } from "../../services/namespaces/list";

/**
 * I5: the dashboard's view of P1 (RT-C1): ACTIVE namespaces, newest
 * first, masked, with their stats.
 */
const listForOrg = internal.handler(async ({ context }) => {
  const namespaces = await listDashboardNamespaces({
    organizationId: context.organization.id,
  });
  return namespaces.map(toDashboardNamespace);
});

/** I6: the namespace of the URL's slugs; missing or not ACTIVE → 404 (RT-C3). */
const getBySlug = internal
  .meta({ scope: "organizationSlug" })
  .input(z.object({ orgSlug: z.string(), slug: z.string() }))
  .handler(async ({ input, context }) => {
    const namespace = await getNamespaceBySlug({
      organizationId: context.organization.id,
      slug: input.slug,
    });
    if (!namespace) {
      throw new AgentsetApiError({
        code: "not_found",
        message: "Namespace not found",
      });
    }
    return toDashboardNamespace(namespace);
  });

/** I7: the quick-start steps done. */
const onboardingStatus = internal
  .meta({ scope: "namespace" })
  .input(z.object({ namespaceId: z.string() }))
  .handler(({ context }) => getOnboardingStatus(scopedNamespace(context)));

/** I8: whether the slug is taken in the organization (members only, S-5). */
const checkSlug = internal
  .input(z.object({ slug: z.string() }))
  .handler(({ input, context }) =>
    isNamespaceSlugTaken({
      organizationId: context.organization.id,
      slug: input.slug,
    }),
  );

/** I9: a sample namespace from a demo template (not in every region). */
const createDemo = internal
  .meta({ minRole: "admin" })
  .input(z.object({ templateId: z.string() }))
  .handler(async ({ input, context }) =>
    toDashboardNamespace(
      await createDemoNamespace({
        organizationId: context.organization.id,
        plan: context.organization.plan,
        templateId: input.templateId,
      }),
    ),
  );

export const namespaces = {
  listForOrg,
  getBySlug,
  onboardingStatus,
  checkSlug,
  createDemo,
};
