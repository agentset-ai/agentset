import { createServerFn } from "@tanstack/react-start";

/**
 * A no-op server function: the e2e CSRF cases call it at
 * `/_serverFn/<id>` (e2e/start/scaffold.spec.ts).
 */
export const ping = createServerFn({ method: "POST" }).handler(() => ({
  pong: true,
}));
