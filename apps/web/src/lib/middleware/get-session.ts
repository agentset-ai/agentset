import type { NextRequest, NextResponse } from "next/server";

import { logError } from "@agentset/utils";

import type { Session } from "../auth-types";
import { loadSessionForHost } from "../auth";

export type MiddlewareSession =
  | { state: "signed-in"; session: Session }
  // the cookie has no usable session (bad signature, expired, deleted)
  | { state: "signed-out" }
  // the lookup failed; nothing is known about the cookie
  | { state: "unknown" };

const UNKNOWN: MiddlewareSession = { state: "unknown" };

const isSession = (value: unknown): value is Session =>
  typeof value === "object" &&
  value !== null &&
  "session" in value &&
  typeof value.session === "object" &&
  value.session !== null &&
  "user" in value &&
  typeof value.user === "object" &&
  value.user !== null;

// the session of the request's cookies, resolved in process with the auth
// instance of the request host, since custom domain sessions only work there
export const getMiddlewareSession = async (
  req: NextRequest,
): Promise<MiddlewareSession> => {
  const host = req.headers.get("host");
  if (!host) return UNKNOWN;

  try {
    // only an explicit null means signed out; anything else unexpected is
    // unknown, as the session route answered before L3-01
    const session: unknown = await loadSessionForHost(req.headers, host);
    if (session === null) return { state: "signed-out" };
    return isSession(session) ? { state: "signed-in", session } : UNKNOWN;
  } catch (error) {
    // never signed out, which deletes the cookie
    logError("Failed to load the middleware session", error);
    return UNKNOWN;
  }
};

// cookie names better-auth's getSessionCookie reads, so a deleted cookie is
// never seen as a session again
const SESSION_COOKIES = [
  "better-auth.session_token",
  "better-auth-session_token",
].flatMap((name) => [`__Secure-${name}`, name]);

// deletes the session cookie of a signed out visitor; without this, a cookie
// that no longer resolves keeps them bouncing between / and /login
export const deleteSessionCookie = (res: NextResponse) => {
  for (const name of SESSION_COOKIES) {
    res.cookies.set(name, "", {
      path: "/",
      maxAge: 0,
      // required to touch `__Secure-` cookies
      secure: true,
      httpOnly: true,
      sameSite: "lax",
    });
  }
  return res;
};
