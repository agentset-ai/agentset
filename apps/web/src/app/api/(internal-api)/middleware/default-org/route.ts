import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isInternalMiddlewareRequest } from "@/lib/internal-api";

import { getDefaultOrganizationSlug } from "@agentset/api/hosting/default-org";

// Compat for the previous deployment's proxy (EU Skew Protection keeps it up
// to 12 h); nothing in this deployment calls it. Delete with
// INTERNAL_MIDDLEWARE_SECRET once both regions have run this release > 12 h.

export const GET = async (req: NextRequest) => {
  if (!isInternalMiddlewareRequest(req)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const searchParams = req.nextUrl.searchParams;
  const userId = searchParams.get("userId");

  if (!userId) {
    return NextResponse.json(
      { message: "userId is required" },
      { status: 400 },
    );
  }

  return NextResponse.json({
    slug: await getDefaultOrganizationSlug({
      userId,
      activeOrganizationId: searchParams.get("activeOrganizationId"),
    }),
  });
};
