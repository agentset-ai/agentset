/**
 * Runs the public API's Next route handler in-process: the oRPC catch-all
 * (`/api/v1/[[...rest]]`, the only public route file since L2-07) is called
 * with a NextRequest, as Next would after the api-host rewrite (`/v1/*` →
 * `/api/v1/*`). Every external service is faked
 * (@agentset/test-utils/fakes); Postgres and Redis are real.
 */
import { NextRequest } from "next/server";
import { vi } from "vitest";

import type { Region } from "@agentset/test-utils/region";
import { flushWorkerRedis, truncateAll } from "@agentset/test-utils";
import {
  installFakes,
  resetFakes,
  vercelFunctionsFake,
} from "@agentset/test-utils/fakes";
import { importForRegion } from "@agentset/test-utils/region";

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** The oRPC REST mount: every method, every path. */
type CatchAllModule = Record<Method, (req: Request) => Promise<Response>>;

const CATCH_ALL = () => import("@/app/api/(public-api)/v1/[[...rest]]/route");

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

const MOUNT_ORIGINS: Record<Mount, string> = {
  api: "http://localhost:3000",
  root: "http://api.localhost:3000",
};

export const toNextRequest = (request: ApiRequest, mount: Mount) => {
  const headers = new Headers(request.headers);
  let body: string | undefined;
  if (typeof request.body === "string") body = request.body;
  else if (request.body !== undefined) {
    body = JSON.stringify(request.body);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
  }
  // both mounts reach the handler as /api/v1/* (the api host is rewritten)
  return new NextRequest(new URL(`/api${request.path}`, MOUNT_ORIGINS[mount]), {
    method: request.method,
    headers,
    body,
  });
};

export interface ApiApp<M = undefined> {
  region: Region;
  /** Extra modules loaded in the same module graph (see loadApiApp). */
  modules: M;
  /** Calls the catch-all; waits for after()/waitUntil work. */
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
  const { catchAll, db, modules } = await importForRegion(
    region,
    async () => {
      const catchAll = (await CATCH_ALL()) as unknown as CatchAllModule;
      const { db } = await import("@agentset/db/client");
      const modules = (await loadModules?.()) as M;
      return { catchAll, db, modules };
    },
    { env: "harness" },
  );

  return {
    region,
    modules,
    fetch: async (request, mount = "api") => {
      const response = await catchAll[request.method as Method](
        toNextRequest(request, mount),
      );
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
