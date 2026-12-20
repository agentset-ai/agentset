/**
 * Start's server entry: the default handler, plus what Next runs in
 * instrumentation.ts `register()` once per server instance before the
 * first request. GR11: log the runtime zone on the first request, never at
 * module load (log-only until L4-09 makes it throw).
 */
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { checkRuntimeTimezone } from "@agentset/db/timezone";

let started = false;

export default createServerEntry({
  fetch(request, opts) {
    if (!started) {
      started = true;
      checkRuntimeTimezone("web");
    }
    return handler.fetch(request, opts);
  },
});
