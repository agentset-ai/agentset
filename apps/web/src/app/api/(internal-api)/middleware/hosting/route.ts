import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { isInternalMiddlewareRequest } from "@/lib/internal-api";

import { findHosting } from "@agentset/api/hosting/resolve";

// Compat for the previous deployment's proxy (EU Skew Protection keeps it up
// to 12 h); nothing in this deployment calls it. Delete with
// INTERNAL_MIDDLEWARE_SECRET once both regions have run this release > 12 h.

const isHostingLookupMode = (
  mode: string | null,
): mode is "domain" | "slug" => {
  return mode === "domain" || mode === "slug";
};

export const GET = async (req: NextRequest) => {
  if (!isInternalMiddlewareRequest(req)) {
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });
  }

  const searchParams = req.nextUrl.searchParams;
  const mode = searchParams.get("mode");
  const value = searchParams.get("value");

  if (!isHostingLookupMode(mode) || !value) {
    return NextResponse.json(
      { message: "mode and value are required" },
      { status: 400 },
    );
  }

  // the value as sent (the previous proxy normalized the host itself) and no
  // runtime cache write (it caches the answer); on EU, routing fields only
  return NextResponse.json({ hosting: await findHosting({ mode, value }) });
};
