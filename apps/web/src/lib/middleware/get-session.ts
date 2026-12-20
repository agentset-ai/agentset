import type { NextRequest, NextResponse } from "next/server";

import type { HostSession } from "../host-session";
import { loadSessionForHost } from "../auth";
import {
  DELETED_COOKIE,
  getHostSession,
  SESSION_COOKIES,
} from "../host-session";

export type MiddlewareSession = HostSession;

// the session of the request's cookies, resolved in process with the auth
// instance of the request host, since custom domain sessions only work there
export const getMiddlewareSession = (
  req: NextRequest,
): Promise<MiddlewareSession> =>
  getHostSession(loadSessionForHost, req.headers, req.headers.get("host"));

// deletes the session cookie of a signed out visitor; without this, a cookie
// that no longer resolves keeps them bouncing between / and /login
export const deleteSessionCookie = (res: NextResponse) => {
  for (const name of SESSION_COOKIES) {
    res.cookies.set(name, "", DELETED_COOKIE);
  }
  return res;
};
