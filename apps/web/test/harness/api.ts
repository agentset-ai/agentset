/**
 * Runs the public API in-process as the Start route (src/routes/api/v1/$.ts)
 * serves it: `createRestHandler(router)` called with the public URL,
 * `/api/v1/*` on the app host and `/v1/*` on the api host. Every external
 * service is faked (@agentset/test-utils/fakes); Postgres and Redis are
 * real. The goldens replay the same way in packages/api/test/contract.
 */
import { vi } from "vitest";

import type { Region } from "@agentset/test-utils/region";
import { flushWorkerRedis, truncateAll } from "@agentset/test-utils";
import {
  installFakes,
  resetFakes,
  vercelFunctionsFake,
} from "@agentset/test-utils/fakes";
import { importForRegion } from "@agentset/test-utils/region";

/** Where the API is reached: the app host's `/api/v1` or the api host's `/v1`. */
export type Mount = "api" | "root";

export interface ApiRequest {
  method: string;
  /** Path without mount prefix, e.g. `/v1/namespace?limit=1`. */
  path: string;
  headers?: Record<string, string>;
  /** Raw body; objects are sent as JSON. */
  body?: string | Record<string, unknown> | unknown[];
}

const MOUNTS: Record<Mount, { origin: string; prefix: string }> = {
  api: { origin: "http://localhost:3000", prefix: "/api" },
  root: { origin: "http://api.localhost:3000", prefix: "" },
};

/** The request a client sends to the mount, at its public URL. */
export const toRequest = (request: ApiRequest, mount: Mount) => {
  const headers = new Headers(request.headers);
  let body: string | undefined;
  if (typeof request.body === "string") body = request.body;
  else if (request.body !== undefined) {
    body = JSON.stringify(request.body);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
  }
  const { origin, prefix } = MOUNTS[mount];
  return new Request(new URL(`${prefix}${request.path}`, origin), {
    method: request.method,
    headers,
    body,
  });
};

export interface ApiApp<M = undefined> {
  region: Region;
  /** Extra modules loaded in the same module graph (see loadApiApp). */
  modules: M;
  /** Calls the REST handler; waits for waitUntil work. */
  fetch: (request: ApiRequest, mount?: Mount) => Promise<Response>;
  dispose: () => Promise<void>;
}

/**
 * Loads the public API as the region's deployment runs it. Keep the env
 * stubbed (no vi.unstubAllEnvs) until dispose: some modules read it lazily.
 */
export const loadApiApp = async <M = undefined>(
  region: Region,
  loadModules?: () => Promise<M>,
): Promise<ApiApp<M>> => {
  installFakes();
  const { handleRest, db, modules } = await importForRegion(
    region,
    async () => {
      const [{ createRestHandler }, { router }, { db }] = await Promise.all([
        import("@agentset/api/orpc/handlers/rest"),
        import("@agentset/api/router/index"),
        import("@agentset/db/client"),
      ]);
      const modules = (await loadModules?.()) as M;
      return { handleRest: createRestHandler(router), db, modules };
    },
    { env: "harness" },
  );

  return {
    region,
    modules,
    fetch: async (request, mount = "api") => {
      const response = await handleRest(toRequest(request, mount));
      await vercelFunctionsFake.drain();
      return response;
    },
    dispose: async () => {
      await vercelFunctionsFake.drain();
      await db.$disconnect();
      vi.unstubAllEnvs();
    },
  };
};

/** Empty database, Redis and fakes (the app's caches included). */
export const resetState = async () => {
  await vercelFunctionsFake.drain();
  await truncateAll();
  await flushWorkerRedis();
  resetFakes();
};

export const readJson = async (response: Response) =>
  JSON.parse(await response.text()) as Record<string, unknown> & {
    data?: unknown;
    error?: { code: string; message: string; doc_url?: string };
  };
