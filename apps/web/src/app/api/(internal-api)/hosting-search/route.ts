import { createHostingSearchRoute } from "@/lib/api/routes/hosting-search";
import { getSessionForHost } from "@/lib/auth";

export const maxDuration = 120;

/** Start serves the same at src/routes/api/hosting-search.ts. */
export const POST = createHostingSearchRoute({ getSessionForHost });
