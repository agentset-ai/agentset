/**
 * Runs the public API in-process as the TanStack Start route
 * (apps/web/src/routes/api/v1/$.ts) serves it: `createRestHandler(router)`
 * called with the public URL, `/api/v1/*` on the app host and `/v1/*` on
 * the api host (the handler strips `/api` only when the path has it).
 * Every external service is faked (@agentset/test-utils/fakes); Postgres
 * and Redis are real.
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

export interface ApiApp {
  region: Region;
  /** Calls the REST handler; waits for waitUntil work. */
  fetch: (request: ApiRequest, mount?: Mount) => Promise<Response>;
  dispose: () => Promise<void>;
}

/**
 * Loads the public API as the region's deployment runs it. Keep the env
 * stubbed (no vi.unstubAllEnvs) until dispose: some modules read it lazily.
 */
export const loadApiApp = async (region: Region): Promise<ApiApp> => {
  installFakes();
  const { handleRest, db } = await importForRegion(
    region,
    async () => {
      const [{ createRestHandler }, { router }, { db }] = await Promise.all([
        import("../../src/orpc/handlers/rest"),
        import("../../src/router/index"),
        import("@agentset/db/client"),
      ]);
      return { handleRest: createRestHandler(router), db };
    },
    { env: "harness" },
  );

  return {
    region,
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
