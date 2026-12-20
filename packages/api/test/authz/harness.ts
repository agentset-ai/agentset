/**
 * Loads the oRPC handlers and a router as the region's deployment runs them
 * (real Postgres and Redis, every external service faked) and calls
 * procedures over the RPC mount as the dashboard does. The session comes
 * from a test cookie: the host-bound better-auth lookup is the RPC mount's
 * job (L2-11).
 */
import type { NestedClient } from "@orpc/client";
import type { AnyProcedure, AnyRouter } from "@orpc/server";
import { vi } from "vitest";

import type { Region } from "@agentset/test-utils/region";
import { installFakes, uninstallFakeModules } from "@agentset/test-utils/fakes";
import { importForRegion } from "@agentset/test-utils/region";

import type { Outcome, ProcedureEntry } from "./matrix";
import type { UserAlias } from "./world";
import { SESSION_COOKIE } from "./matrix";
import { USERS } from "./world";

const loadModules = async () => {
  const [
    orpcServer,
    { createORPCClient },
    { RPCLink },
    { createRpcHandler },
    { createRestHandler, restHandlerOptions },
    { assertEager },
    { router },
    { db },
    { NamespaceSchema },
  ] = await Promise.all([
    import("@orpc/server"),
    import("@orpc/client"),
    import("@orpc/client/fetch"),
    import("../../src/orpc/handlers/rpc"),
    import("../../src/orpc/handlers/rest"),
    import("../../src/orpc/handlers/routes"),
    import("../../src/router/index"),
    import("@agentset/db/client"),
    import("@agentset/api-contract/schemas/namespace"),
  ]);
  return {
    orpcServer,
    createORPCClient,
    RPCLink,
    createRpcHandler,
    createRestHandler,
    restHandlerOptions,
    assertEager,
    router: router as AnyRouter,
    /** The contract's namespace output, as this module graph loaded it. */
    NamespaceSchema: NamespaceSchema as unknown,
    disconnect: () => db.$disconnect(),
  };
};

export type AuthzModules = Awaited<ReturnType<typeof loadModules>>;

/** The app host the RPC mount serves in these tests (M-2). */
export const APP_HOST = "localhost:3000";

/** The deployment's app URL (Stripe return URLs, S-7). */
export const APP_BASE_URL = `http://${APP_HOST}`;

/** Per call: the request headers the browser would send. */
interface CallContext {
  headers?: Record<string, string>;
}

const sessionFrom = (headers: Headers) => {
  const alias = new RegExp(`(?:^|;\\s*)${SESSION_COOKIE}=([^;]+)`).exec(
    headers.get("cookie") ?? "",
  )?.[1] as UserAlias | undefined;
  const id = alias && USERS[alias];
  return Promise.resolve(
    id
      ? {
          user: { id, email: `${alias}@authz.example.test` },
          session: { id: `session-${id}` },
        }
      : null,
  );
};

/**
 * The router's procedures with their dotted paths. A `lazy()` section throws:
 * traversal would skip its procedures, and they'd get no row.
 */
const proceduresOf = (modules: AuthzModules, router: AnyRouter) => {
  const entries: ProcedureEntry[] = [];
  const lazies = modules.orpcServer.traverseContractProcedures(
    { router, path: [] },
    ({ contract, path }) => {
      entries.push({
        path: path.join("."),
        procedure: contract as AnyProcedure,
      });
    },
  );
  modules.assertEager(lazies);
  return entries;
};

/** RPC calls and REST requests against `router`. */
export const mountRouter = (
  modules: AuthzModules,
  router: AnyRouter,
  restOptions = modules.restHandlerOptions(),
) => {
  const handleRpc = modules.createRpcHandler(router, {
    isAppHost: (host) => host === APP_HOST,
    appBaseUrl: () => APP_BASE_URL,
  });
  const link = new modules.RPCLink<CallContext>({
    url: `http://${APP_HOST}/api/rpc`,
    fetch: (request) =>
      handleRpc(request, { getSession: () => sessionFrom(request.headers) }),
    // what a same-origin dashboard page sends, plus the call's headers
    headers: ({ context }) => ({
      "sec-fetch-site": "same-origin",
      ...context.headers,
    }),
  });
  const client: NestedClient<CallContext> = modules.createORPCClient(link);

  const call = async (
    path: string,
    input: unknown,
    headers: Record<string, string>,
  ): Promise<Outcome> => {
    const procedure = path
      .split(".")
      .reduce<unknown>(
        (node, key) => (node as Record<string, unknown>)[key],
        client,
      ) as (input: unknown, options: unknown) => Promise<unknown>;
    try {
      return {
        ok: true,
        output: await procedure(input, { context: { headers } }),
      };
    } catch (error) {
      const { code, status, message } = error as {
        code: string;
        status: number;
        message: string;
      };
      return { ok: false, code, status, message };
    }
  };

  return {
    procedures: proceduresOf(modules, router),
    call,
    handleRest: modules.createRestHandler(router, restOptions),
  };
};

/** `loadExtra` imports more modules into the same module graph. */
export const loadAuthz = async <T = undefined>(
  region: Region,
  loadExtra?: () => Promise<T>,
) => {
  installFakes();
  const { modules, extra } = await importForRegion(
    region,
    async () => ({
      modules: await loadModules(),
      extra: (await loadExtra?.()) as T,
    }),
    { env: "harness" },
  );
  return {
    modules,
    extra,
    dispose: async () => {
      await modules.disconnect();
      uninstallFakeModules();
      vi.unstubAllEnvs();
    },
  };
};
