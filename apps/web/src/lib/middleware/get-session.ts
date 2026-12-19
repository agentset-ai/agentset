import type { NextRequest } from "next/server";

import type { Session } from "../auth-types";
import {
  getInternalMiddlewareUrl,
  getPreviewBypassHeaders,
} from "./internal-api";

// the request's session, null when the cookie resolves to no session, or
// undefined when the lookup itself failed
export const getMiddlewareSession = async (
  req: NextRequest,
): Promise<Session | null | undefined> => {
  // fixed app origin, never the request host: the signed session cookie validates there
  const response = await fetch(
    getInternalMiddlewareUrl("/api/auth/get-session"),
    {
      headers: {
        cookie: req.headers.get("cookie") ?? "",
        "Content-Type": "application/json",
        ...getPreviewBypassHeaders(),
      },
    },
  );

  if (!response.ok) {
    return undefined;
  }

  try {
    const data = (await response.json()) as Session | null;
    return data;
  } catch {
    return undefined;
  }
};
