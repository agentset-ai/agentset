/**
 * Next runs `register()` once per server instance, before the first request.
 * GR11: log the runtime zone (log-only until L4-09 makes it throw); here and
 * not at module load, so tests in other zones import freely.
 */
export async function register() {
  // eslint-disable-next-line no-restricted-properties, turbo/no-undeclared-env-vars -- set by Next.js per runtime, not app config
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { checkRuntimeTimezone } = await import("@agentset/db/timezone");
  checkRuntimeTimezone("web");
}
