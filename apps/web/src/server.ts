/**
 * Start's server entry: the default handler, plus a once-per-instance
 * check before the first request. GR11: log the runtime zone on the first
 * request, never at module load (log-only until L4-09 makes it throw). A
 * page load without `text/html` in its Accept gets the page, as Next did
 * (withHtmlAccept).
 */
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

import { checkRuntimeTimezone } from "@agentset/db/timezone";

import { withHtmlAccept } from "./lib/start/request";

let started = false;

export default createServerEntry({
  fetch(request, opts) {
    if (!started) {
      started = true;
      checkRuntimeTimezone("web");
    }
    return handler.fetch(withHtmlAccept(request), opts);
  },
});
