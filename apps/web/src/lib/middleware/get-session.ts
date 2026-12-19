import type { NextRequest } from "next/server";

import type { Session } from "../auth-types";
import {
  getInternalMiddlewareUrl,
  getPreviewBypassHeaders,
} from "./internal-api";

export const getMiddlewareSession = async (req: NextRequest) => {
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
    return null;
  }

  try {
    const data = (await response.json()) as Session | null;
    return data;
  } catch {
    return null;
  }
};
