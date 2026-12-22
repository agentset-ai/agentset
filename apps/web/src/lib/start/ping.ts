import { createServerFn } from "@tanstack/react-start";

/**
 * A no-op server function: the e2e CSRF cases call it at
 * `/_serverFn/<id>` (e2e/start/scaffold.spec.ts). In e2e builds only
 * (VITE_E2E=1, src/routes/__root.tsx): elsewhere nothing imports it, so
 * the build neither bundles nor registers it.
 */
export const ping = createServerFn({ method: "POST" }).handler(() => ({
  pong: true,
}));
