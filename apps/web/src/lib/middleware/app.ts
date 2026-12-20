import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { parse } from "@/lib/middleware/utils";
import { getSessionCookie } from "better-auth/cookies";

import { getDefaultOrganizationSlug } from "@agentset/api/hosting/default-org";

import { defaultOrganizationInput, resolveAppEntry } from "../app-entry";
import { HOSTING_PREFIX } from "../constants";
import { deleteSessionCookie, getMiddlewareSession } from "./get-session";
import HostingMiddleware from "./hosting";

export default async function AppMiddleware(req: NextRequest) {
  const { path, fullPath } = parse(req);

  if (path.startsWith(HOSTING_PREFIX)) {
    return HostingMiddleware(req, "path");
  }

  // A1–A3 (lib/app-entry.ts, shared with TanStack Start)
  const entry = await resolveAppEntry({
    path,
    hasSessionCookie: !!getSessionCookie(req),
    lookupSession: () => getMiddlewareSession(req),
    defaultOrganizationSlug: (session) =>
      getDefaultOrganizationSlug(defaultOrganizationInput(session)),
  });

  const res =
    entry.action === "render"
      ? // the page, at the same URL
        NextResponse.rewrite(new URL(`/app.agentset.ai${fullPath}`, req.url))
      : NextResponse.redirect(new URL(entry.location, req.url));

  return entry.clearCookie ? deleteSessionCookie(res) : res;
}
