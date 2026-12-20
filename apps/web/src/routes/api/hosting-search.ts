import { createHostingSearchRoute } from "@/lib/api/routes/hosting-search";
import { getSessionForHost } from "@/lib/start/auth";
import { methodHandlers } from "@/lib/start/server-routes";
import { createFileRoute } from "@tanstack/react-router";

const hostingSearch = createHostingSearchRoute({ getSessionForHost });

/** A hosting's search page (lib/api/routes/hosting-search.ts), JSON. */
export const Route = createFileRoute("/api/hosting-search")({
  server: {
    handlers: methodHandlers({ POST: ({ request }) => hostingSearch(request) }),
  },
});
