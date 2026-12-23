/**
 * Start's server entry: the default handler, plus a once-per-instance
 * setup before the first request. GR11: log the runtime zone on the first
 * request, never at module load (log-only until prod logs show UTC in both
 * regions, docs/ops/drizzle.md). A page load without `text/html` in its
 * Accept gets the page, as Next did (withHtmlAccept).
 */
import { logAiSdkWarnings } from "@/lib/ai-sdk-warnings";
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { checkRuntimeTimezone } from "@agentset/db/timezone";

import { withHtmlAccept } from "./lib/start/request";

let started = false;

export default createServerEntry({
  fetch(request, opts) {
    if (!started) {
      started = true;
      checkRuntimeTimezone("web");
      // the AI SDK's warnings, without the dropped temperature of reasoning
      // models on every step of every chat
      globalThis.AI_SDK_LOG_WARNINGS = logAiSdkWarnings;
    }
    return handler.fetch(withHtmlAccept(request), opts);
  },
});
