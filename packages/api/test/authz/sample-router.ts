/**
 * A small router for the harness self-test: public procedures on `pub`, two
 * internal ones on `internal` (orpc/internal.ts), real Prisma handlers. Each variant
 * plants one mistake the harness must catch.
 */
import type { Rows } from "./matrix";
import { WORLD } from "./world";

export interface Variant {
  leak?: "S-4" | "S-8" | "RT-S3";
  /** An internal procedure built without that middleware. */
  drop?: "role" | "membership";
}

export const loadSampleModules = async () => {
  const [
    { pub },
    { mw },
    { authMiddleware },
    { tenantMiddleware },
    { namespaceMiddleware },
    { internal: internalBuilder },
    { toNamespaceOutput },
    { toIngestJobOutput },
    { AgentsetApiError },
    { db },
    { normalizeId, prefixId },
    { z },
  ] = await Promise.all([
    import("../../src/orpc/base"),
    import("../../src/orpc/middleware/meta"),
    import("../../src/orpc/middleware/auth"),
    import("../../src/orpc/middleware/tenant"),
    import("../../src/orpc/middleware/namespace"),
    import("../../src/orpc/internal"),
    import("../../src/orpc/mappers/namespace"),
    import("../../src/orpc/mappers/ingest-job"),
    import("../../src/errors"),
    import("@agentset/db/client"),
    import("@agentset/utils"),
    import("zod/v4"),
  ]);

  return (variant: Variant = {}) => {
    const scoped = mw()
      .use(authMiddleware)
      .use(tenantMiddleware)
      .use(namespaceMiddleware);
    // as built: the internal builder the app router uses
    const internal = variant.drop === "role" ? scoped : internalBuilder;

    const listWebhooks =
      variant.drop === "membership"
        ? // takes the organization from the header without a membership check
          mw()
            .use(authMiddleware)
            .handler(({ context }) =>
              db.webhook.findMany({
                where: {
                  organizationId: normalizeId(
                    context.reqHeaders?.get("x-organization-id") ?? "",
                    "org_",
                  ),
                },
                select: { id: true, name: true, url: true },
              }),
            )
        : internal.handler(({ context }) =>
            db.webhook.findMany({
              where: { organizationId: context.organization.id },
              select: {
                id: true,
                name: true,
                url: true,
                secret: variant.leak === "RT-S3",
              },
            }),
          );

    return {
      public: {
        namespaces: {
          list: pub.namespaces.list.handler(async ({ context }) => {
            const namespaces = await db.namespace.findMany({
              where: {
                organizationId: context.organization.id,
                status: "ACTIVE",
              },
              orderBy: { id: "asc" },
            });
            return namespaces.map((n) => toNamespaceOutput(n, context));
          }),
          get: pub.namespaces.get.handler(({ context }) => {
            const namespace = context.namespace!;
            return variant.leak === "S-4"
              ? {
                  ...namespace,
                  id: prefixId(namespace.id, "ns_"),
                  organizationId: prefixId(namespace.organizationId, "org_"),
                }
              : toNamespaceOutput(namespace, context);
          }),
          delete: pub.namespaces.delete.handler(async ({ context }) => {
            const namespace = await db.namespace.update({
              where: { id: context.namespace!.id },
              data: { status: "DELETING" },
            });
            return toNamespaceOutput(namespace, context);
          }),
        },
        ingestJobs: {
          get: pub.ingestJobs.get.handler(async ({ input, context }) => {
            const job = await db.ingestJob.findFirst({
              where: {
                id: normalizeId(input.jobId, "job_"),
                namespaceId: context.namespace!.id,
              },
            });
            if (!job) {
              throw new AgentsetApiError({
                code: "not_found",
                message: "Ingest job not found.",
              });
            }
            return variant.leak === "S-8"
              ? { ...job, id: prefixId(job.id, "job_") }
              : toIngestJobOutput(job, context);
          }),
        },
      },
      internal: {
        webhooks: {
          list: listWebhooks,
          remove: internal
            .meta({ minRole: "admin" })
            .input(z.object({ webhookId: z.string() }))
            .handler(async ({ input, context }) => {
              await db.webhook.deleteMany({
                where: {
                  id: input.webhookId,
                  organizationId: context.organization.id,
                },
              });
              return { success: true };
            }),
        },
      },
    };
  };
};

export const sampleRows: Rows = {
  "public.namespaces.list": { scope: "organization", minRole: "member" },
  "public.namespaces.get": {
    scope: "namespace",
    minRole: "member",
    input: ({ namespaceId }) => ({ namespaceId }),
  },
  "public.namespaces.delete": {
    scope: "namespace",
    minRole: "admin",
    input: ({ namespaceId }) => ({ namespaceId }),
  },
  "public.ingestJobs.get": {
    scope: "namespace",
    minRole: "member",
    input: ({ namespaceId }) => ({
      namespaceId,
      jobId: `job_${WORLD.crawlJob}`,
    }),
  },
  "internal.webhooks.list": { scope: "organization", minRole: "member" },
  "internal.webhooks.remove": {
    scope: "organization",
    minRole: "admin",
    input: () => ({ webhookId: WORLD.webhook }),
  },
};
