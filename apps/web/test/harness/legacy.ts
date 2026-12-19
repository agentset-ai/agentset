/**
 * Runs the legacy Next route handlers of the public API in-process: the
 * route module exports are called with a NextRequest, as Next would after
 * the api-host rewrite (`/v1/*` → `/api/v1/*`). Every external service is
 * faked (@agentset/test-utils/fakes); Postgres and Redis are real.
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

type RouteModule = Partial<
  Record<
    "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
    (
      req: NextRequest,
      ctx: { params: Promise<Record<string, string>> },
    ) => Promise<Response>
  >
>;

const ROUTE_MODULES = {
  "/v1/namespace": () => import("@/app/api/(public-api)/v1/namespace/route"),
  "/v1/namespace/:namespaceId": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/route"),
  "/v1/namespace/:namespaceId/ingest-jobs": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/ingest-jobs/route"),
  "/v1/namespace/:namespaceId/ingest-jobs/:jobId": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/ingest-jobs/[jobId]/route"),
  "/v1/namespace/:namespaceId/ingest-jobs/:jobId/re-ingest": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/ingest-jobs/[jobId]/re-ingest/route"),
  "/v1/namespace/:namespaceId/documents": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/documents/route"),
  "/v1/namespace/:namespaceId/documents/:documentId": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/documents/[documentId]/route"),
  "/v1/namespace/:namespaceId/documents/:documentId/chunks-download-url": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/documents/[documentId]/chunks-download-url/route"),
  "/v1/namespace/:namespaceId/documents/:documentId/file-download-url": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/documents/[documentId]/file-download-url/route"),
  "/v1/namespace/:namespaceId/search": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/search/route"),
  "/v1/namespace/:namespaceId/uploads": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/uploads/route"),
  "/v1/namespace/:namespaceId/uploads/batch": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/uploads/batch/route"),
  "/v1/namespace/:namespaceId/hosting": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/hosting/route"),
  "/v1/namespace/:namespaceId/warm-up": () =>
    import("@/app/api/(public-api)/v1/namespace/[namespaceId]/warm-up/route"),
} satisfies Record<string, () => Promise<RouteModule>>;

type RoutePattern = keyof typeof ROUTE_MODULES;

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

const matchRoute = (pathname: string) => {
  const segments = pathname.split("/").filter(Boolean);
  for (const pattern of Object.keys(ROUTE_MODULES) as RoutePattern[]) {
    const parts = pattern.split("/").filter(Boolean);
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const ok = parts.every((part, i) => {
      const segment = segments[i]!;
      if (part.startsWith(":")) {
        params[part.slice(1)] = decodeURIComponent(segment);
        return true;
      }
      return part === segment;
    });
    if (ok) return { pattern, params };
  }
  return null;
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

export interface LegacyApp<M = undefined> {
  region: Region;
  /** Extra modules loaded in the same module graph (see loadLegacyApp). */
  modules: M;
  /** Dispatches like Next's router; waits for after()/waitUntil work. */
  fetch: (request: ApiRequest, mount?: Mount) => Promise<Response>;
  dispose: () => Promise<void>;
}

/**
 * Loads the legacy API as the region's deployment runs it. Keep the env
 * stubbed (no vi.unstubAllEnvs) until dispose: some modules read it lazily.
 */
export const loadLegacyApp = async <M = undefined>(
  region: Region,
  loadModules?: () => Promise<M>,
): Promise<LegacyApp<M>> => {
  installFakes();
  const { routes, db, modules } = await importForRegion(
    region,
    async () => {
      const entries = await Promise.all(
        Object.entries(ROUTE_MODULES).map(
          async ([pattern, load]) =>
            [pattern, (await load()) as RouteModule] as const,
        ),
      );
      const { db } = await import("@agentset/db/client");
      const modules = (await loadModules?.()) as M;
      return { routes: Object.fromEntries(entries), db, modules };
    },
    { env: "harness" },
  );

  return {
    region,
    modules,
    fetch: async (request, mount = "api") => {
      const pathname = request.path.split("?")[0]!;
      const match = matchRoute(pathname);
      const handler = match && routes[match.pattern]?.[request.method as "GET"];
      if (!match || !handler) {
        throw new Error(
          `No legacy handler for ${request.method} ${pathname} (framework-level cases belong to L1-04)`,
        );
      }
      const response = await handler(toNextRequest(request, mount), {
        params: Promise.resolve(match.params),
      });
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
