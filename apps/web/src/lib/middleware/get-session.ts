import type { NextRequest } from "next/server";

import type { Session } from "../auth-types";
import {
  getInternalMiddlewareHeaders,
  getInternalMiddlewareUrl,
} from "./internal-api";

export const getMiddlewareSession = async (req: NextRequest) => {
  // fixed app origin, never the request host; the route resolves the session
  // for the request host, since custom domain sessions only work there
  const searchParams = new URLSearchParams({
    host: req.headers.get("host") ?? "",
  });

  const response = await fetch(
    getInternalMiddlewareUrl(`/api/middleware/session?${searchParams}`),
    {
      headers: getInternalMiddlewareHeaders(req),
      cache: "no-store",
    },
  );

  if (!response.ok) {
    return null;
  }

  try {
    const data = (await response.json()) as { session: Session | null };
    return data.session;
  } catch {
    return null;
  }
};
