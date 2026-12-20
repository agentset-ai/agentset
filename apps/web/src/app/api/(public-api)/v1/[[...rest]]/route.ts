import { createRestHandler } from "@agentset/api/orpc/handlers/rest";
import { router } from "@agentset/api/router/index";

/**
 * The oRPC REST mount of the public API (`/api/v1/*` on every host, `/v1/*`
 * on the API host after its rewrite). It serves every public operation
 * (the cutover PRs deleted the legacy route files: L2-06 namespaces,
 * warm-up and search; L2-07 the rest) and answers unknown paths with a
 * JSON 404 (M-1).
 */
const handleRest = createRestHandler(router);

export const GET = handleRest;
export const HEAD = handleRest;
export const POST = handleRest;
export const PUT = handleRest;
export const PATCH = handleRest;
export const DELETE = handleRest;
export const OPTIONS = handleRest;
