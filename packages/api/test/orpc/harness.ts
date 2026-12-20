/**
 * Loads the oRPC boundary against the fake backend (./fake.ts) for a region
 * and builds a test router on `pub`: the procedures the compatibility spike
 * exercised, with handlers that call the fakes the way the legacy route
 * handlers call the services, plus an internal (RPC-only) procedure.
 */
import type { RouterClient } from "@orpc/server";
import { vi } from "vitest";

import type { Region } from "@agentset/test-utils/region";
import { importForRegion } from "@agentset/test-utils/region";

import * as fake from "./fake";

/** Modules the boundary reaches for I/O, replaced by the fakes. */
const MOCKED = [
  "../../src/api-key",
  "../../src/rate-limit",
  "../../src/services/namespaces/cache",
  "../../src/services/organizations/membership",
  "../../src/analytics",
] as const;

export const unmockBoundary = () => {
  for (const path of MOCKED) vi.doUnmock(path);
};

/** A namespace name that makes the update return an invalid output (legacy: 422). */
export const BAD_OUTPUT_NAME = "__bad_output__";

const loadModules = async () => {
  vi.doMock("../../src/api-key", () => ({
    getApiKeyInfo: fake.getApiKeyInfo,
  }));
  vi.doMock("../../src/rate-limit", () => ({ ratelimit: fake.ratelimit }));
  vi.doMock("../../src/services/namespaces/cache", () => ({
    getCachedNamespace: fake.getCachedNamespace,
  }));
  vi.doMock("../../src/services/organizations/membership", () => ({
    getMembership: fake.getMembership,
    getNamespaceForMember: fake.getNamespaceForMember,
  }));
  vi.doMock("../../src/analytics", () => fake.analytics);

  const [
    { pub },
    rest,
    rpc,
    errors,
    { toIngestJobOutput },
    { toNamespaceOutput },
    { toHostingOutput },
    { decodeCursor },
    { paginateResults },
    utils,
    orpcServer,
    { createORPCClient },
    { RPCLink },
    documentSchemas,
    ingestJobSchemas,
    namespaceSchemas,
    { internal },
    { z },
  ] = await Promise.all([
    import("../../src/orpc/base"),
    import("../../src/orpc/handlers/rest"),
    import("../../src/orpc/handlers/rpc"),
    import("../../src/errors"),
    import("../../src/orpc/mappers/ingest-job"),
    import("../../src/orpc/mappers/namespace"),
    import("../../src/orpc/mappers/hosting"),
    import("@agentset/api-contract/cursor"),
    import("../../src/services/pagination"),
    import("@agentset/utils"),
    import("@orpc/server"),
    import("@orpc/client"),
    import("@orpc/client/fetch"),
    import("@agentset/api-contract/schemas/document"),
    import("@agentset/api-contract/schemas/ingest-job"),
    import("@agentset/api-contract/schemas/namespace"),
    import("../../src/orpc/internal"),
    import("zod/v4"),
  ]);
  const { AgentsetApiError } = errors;
  const { normalizeId, prefixId } = utils;

  // legacy: Prisma findMany (cursor where + order + take perPage + 1), then
  // paginateResults over the prefixed rows
  const listDocuments = pub.documents.list.handler(({ input, context }) => {
    const { cursor, cursorDirection, perPage, order, statuses } = input;
    const scan =
      cursorDirection === "backward"
        ? order === "desc"
          ? "asc"
          : "desc"
        : order;
    const sign = scan === "desc" ? -1 : 1;
    const after = cursor ? decodeCursor(cursor) : undefined;
    const afterKey = after && {
      createdAt: after.createdAt,
      id: normalizeId(after.id, "doc_"),
    };
    const compare = (
      a: { createdAt: Date; id: string },
      b: { createdAt: Date; id: string },
    ) =>
      a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id);
    const jobId = input.ingestJobId && normalizeId(input.ingestJobId, "job_");

    const rows = fake.state.documents
      .filter(
        (d) =>
          d.namespaceId === context.namespace?.id &&
          (context.tenantId === undefined || d.tenantId === context.tenantId) &&
          (!statuses?.length || statuses.includes(d.status)) &&
          (!jobId || d.ingestJobId === jobId) &&
          (!afterKey || sign * compare(d, afterKey) > 0),
      )
      .sort((a, b) => sign * compare(a, b))
      .slice(0, perPage + 1)
      .map((d) => ({
        ...d,
        id: prefixId(d.id, "doc_"),
        ingestJobId: prefixId(d.ingestJobId, "job_"),
      }));
    const page = paginateResults(input, rows);
    return { data: page.records, pagination: page.pagination };
  });

  const createIngestJob = pub.ingestJobs.create.handler(
    ({ input, context }) => {
      const { namespaceId: _namespaceId, ...data } = input;
      try {
        const job = fake.createIngestJob(data, {
          namespaceId: context.namespace!.id,
          tenantId: context.tenantId,
        });
        return toIngestJobOutput(job, context);
      } catch (error) {
        if (error instanceof fake.FakeUniqueError) {
          throw new AgentsetApiError({
            code: "conflict",
            message: `The external ID "${data.externalId}" is already in use.`,
          });
        }
        throw error;
      }
    },
  );

  const getIngestJob = pub.ingestJobs.get.handler(({ input, context }) => {
    const job = fake.state.ingestJobs.find(
      (j) =>
        j.id === normalizeId(input.jobId, "job_") &&
        j.namespaceId === context.namespace!.id,
    );
    if (!job) {
      throw new AgentsetApiError({
        code: "not_found",
        message: "Ingest job not found.",
      });
    }
    return toIngestJobOutput(job, context);
  });

  const listNamespaces = pub.namespaces.list.handler(({ context }) =>
    fake.state.namespaces
      .filter((n) => n.organizationId === context.organization.id)
      .map((n) => toNamespaceOutput(n)),
  );

  const getNamespace = pub.namespaces.get.handler(({ context }) =>
    toNamespaceOutput(context.namespace!),
  );

  // `PUT = PATCH` in the legacy route file
  type UpdateOptions = Parameters<
    Parameters<typeof pub.namespaces.update.handler>[0]
  >[0];
  const update = ({ input, context }: UpdateOptions) => {
    const namespace = context.namespace!;
    if (input.name !== undefined) namespace.name = input.name;
    if (input.slug !== undefined) namespace.slug = input.slug;
    const output = toNamespaceOutput(namespace);
    return input.name === BAD_OUTPUT_NAME
      ? { ...output, createdAt: "not a date" as unknown as Date }
      : output;
  };
  const updateNamespace = pub.namespaces.update.handler(update);
  const updateNamespacePut = pub.namespaces.updatePut.handler(update);

  const deleteNamespace = pub.namespaces.delete.handler(({ context }) => {
    const namespace = context.namespace!;
    namespace.status = "DELETING";
    return toNamespaceOutput(namespace);
  });

  const search = pub.search.execute.handler(() => []);

  // `PUT = PATCH`, as for namespaces
  type UpdateHostingOptions = Parameters<
    Parameters<typeof pub.hosting.update.handler>[0]
  >[0];
  const updateHostingFields = ({ input, context }: UpdateHostingOptions) => {
    const { namespaceId: _namespaceId, ...data } = input;
    const hosting = fake.state.hostings.find(
      (h) => h.namespaceId === context.namespace!.id,
    );
    if (!hosting) {
      throw new AgentsetApiError({
        code: "not_found",
        message: "Hosting is not enabled for this namespace",
      });
    }
    Object.assign(hosting, data, { updatedAt: fake.HOSTING_UPDATED_AT });
    return toHostingOutput(hosting);
  };
  const updateHosting = pub.hosting.update.handler(updateHostingFields);
  const updateHostingPut = pub.hosting.updatePut.handler(updateHostingFields);

  /** RPC only: no REST route, whatever its key path. */
  const ping = orpcServer.os.handler(() => "pong");

  /** RPC only, scoped by `meta.scope` (default organization). */
  const scoped = internal;
  const scopeIds = ({
    context,
  }: {
    context: { organization: { id: string }; namespace?: { id: string } };
  }) => ({
    organizationId: context.organization.id,
    namespaceId: context.namespace?.id ?? null,
  });
  const organizationScoped = scoped.handler(scopeIds);
  const namespaceScoped = scoped
    .meta({ scope: "namespace" })
    .input(z.object({ namespaceId: z.string() }))
    .handler(scopeIds);

  const router = {
    public: {
      documents: { list: listDocuments },
      ingestJobs: { create: createIngestJob, get: getIngestJob },
      namespaces: {
        list: listNamespaces,
        get: getNamespace,
        update: updateNamespace,
        updatePut: updateNamespacePut,
        delete: deleteNamespace,
      },
      search: { execute: search },
      hosting: { update: updateHosting, updatePut: updateHostingPut },
    },
    internal: { ping, organizationScoped, namespaceScoped },
  };

  const handleRpc = rpc.createRpcHandler(router, {
    isAppHost: fake.isAppHost,
    appBaseUrl: fake.appBaseUrl,
  });
  /** An oRPC client of the RPC mount, sending what a same-origin page sends plus `headers`. */
  const rpcClient = (headers: Record<string, string> = {}) =>
    createORPCClient<RouterClient<typeof router>>(
      new RPCLink({
        url: "http://localhost:3000/api/rpc",
        headers: { ...fake.SAME_ORIGIN, ...headers },
        fetch: (request) =>
          handleRpc(request, {
            getSession: () => fake.sessionFromHeaders(request.headers),
          }),
      }),
    );

  return {
    /** The contract's schemas, as this module graph loaded them. */
    schemas: { ...documentSchemas, ...ingestJobSchemas, ...namespaceSchemas },
    router,
    rest,
    rpc,
    errors,
    handleRest: rest.createRestHandler(router),
    handleRpc,
    rpcClient,
    /** Calls a procedure in process with the given context (no transport). */
    callProcedure: orpcServer.call,
  };
};

export const loadBoundary = (region: Region = "us") =>
  importForRegion(region, loadModules, {
    env: { SKIP_ENV_VALIDATION: "1" },
  });

export type Boundary = Awaited<ReturnType<typeof loadBoundary>>;
