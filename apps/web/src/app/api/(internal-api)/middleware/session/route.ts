import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getSessionForHost } from "@/lib/auth";
import { isInternalMiddlewareRequest } from "@/lib/internal-api";

// the session of a middleware request, as resolved on that request's host
export const GET = async (req: NextRequest) => {
  if (!isInternalMiddlewareRequest(req)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const host = req.nextUrl.searchParams.get("host");
  if (!host) {
    return NextResponse.json({ message: "host is required" }, { status: 400 });
  }

  const session = await getSessionForHost(req.headers, host);

  return NextResponse.json(
    { session },
    { headers: { "cache-control": "no-store" } },
  );
};
