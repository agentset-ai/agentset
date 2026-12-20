import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { loadSessionForHost } from "@/lib/auth";
import { isInternalMiddlewareRequest } from "@/lib/internal-api";

import { logError } from "@agentset/utils";

// Compat for the previous deployment's proxy (EU Skew Protection keeps it up
// to 12 h); nothing in this deployment calls it. Delete with
// INTERNAL_MIDDLEWARE_SECRET once both regions have run this release > 12 h.

const NO_STORE = { "cache-control": "no-store" };

// the session of a middleware request, as resolved on that request's host
export const GET = async (req: NextRequest) => {
  if (!isInternalMiddlewareRequest(req)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const host = req.nextUrl.searchParams.get("host");
  if (!host) {
    return NextResponse.json({ message: "host is required" }, { status: 400 });
  }

  try {
    const session = await loadSessionForHost(req.headers, host);
    return NextResponse.json({ session }, { headers: NO_STORE });
  } catch (error) {
    // not `session: null`, which makes the middleware delete the cookie
    logError("Failed to load the middleware session", error);
    return NextResponse.json(
      { message: "Failed to load the session" },
      { status: 500, headers: NO_STORE },
    );
  }
};
