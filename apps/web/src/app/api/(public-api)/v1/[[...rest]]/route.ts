import { createRestHandler } from "@agentset/api/orpc/handlers/rest";
import { router } from "@agentset/api/router/index";

/**
 * The oRPC REST mount of the public API (`/api/v1/*` on every host, `/v1/*`
 * on the API host after its rewrite). Next routes a path to its own route
 * file first, so until the cutover PRs delete the legacy route files this
 * only answers paths they don't serve: a JSON 404 (M-1).
 */
const handleRest = createRestHandler(router);

export const GET = handleRest;
export const HEAD = handleRest;
export const POST = handleRest;
export const PUT = handleRest;
export const PATCH = handleRest;
export const DELETE = handleRest;
export const OPTIONS = handleRest;
