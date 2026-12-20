import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isInternalMiddlewareRequest } from "@/lib/internal-api";

import { hasHostingAccess } from "@agentset/api/hosting/access";

// Compat for the previous deployment's proxy (EU Skew Protection keeps it up
// to 12 h); nothing in this deployment calls it. Delete with
// INTERNAL_MIDDLEWARE_SECRET once both regions have run this release > 12 h.

// whether a signed-in user may open a protected hosting (used on EU, where
// the middleware cache doesn't hold the hosting's allowed emails)
export const GET = async (req: NextRequest) => {
  if (!isInternalMiddlewareRequest(req)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const searchParams = req.nextUrl.searchParams;
  const hostingId = searchParams.get("hostingId");
  const userId = searchParams.get("userId");

  if (!hostingId || !userId) {
    return NextResponse.json(
      { message: "hostingId and userId are required" },
      { status: 400 },
    );
  }

  return NextResponse.json({
    hasAccess: await hasHostingAccess({ hostingId, userId }),
  });
};
