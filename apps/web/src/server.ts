/**
 * Start's server entry: the default handler, plus a once-per-instance
 * setup before the first request. GR11: log the runtime zone on the first
 * request, never at module load (log-only until L4-09 makes it throw).
 */
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { checkRuntimeTimezone } from "@agentset/db/timezone";

let started = false;

export default createServerEntry({
  fetch(request, opts) {
    if (!started) {
      started = true;
      checkRuntimeTimezone("web");
      // the AI SDK logs provider warnings to stderr, e.g. temperature
      // dropped for reasoning models on every step of every chat
      globalThis.AI_SDK_LOG_WARNINGS = false;
    }
    return handler.fetch(request, opts);
  },
});
