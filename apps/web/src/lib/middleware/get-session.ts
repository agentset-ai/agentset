import type { NextRequest, NextResponse } from "next/server";

import type { Session } from "../auth-types";
import {
  getInternalMiddlewareHeaders,
  getInternalMiddlewareUrl,
} from "./internal-api";

export type MiddlewareSession =
  | { state: "signed-in"; session: Session }
  // the cookie has no usable session (bad signature, expired, deleted)
  | { state: "signed-out" }
  // the session route failed; nothing is known about the cookie
  | { state: "unknown" };

const UNKNOWN: MiddlewareSession = { state: "unknown" };

export const getMiddlewareSession = async (
  req: NextRequest,
): Promise<MiddlewareSession> => {
  // fixed app origin, never the request host; the route resolves the session
  // for the request host, since custom domain sessions only work there
  const searchParams = new URLSearchParams({
    host: req.headers.get("host") ?? "",
  });

  const response = await fetch(
    getInternalMiddlewareUrl(`/api/middleware/session?${searchParams}`),
    {
      headers: getInternalMiddlewareHeaders(req),
      cache: "no-store",
    },
  ).catch(() => null);

  if (!response?.ok) return UNKNOWN;

  try {
    const data = (await response.json()) as { session?: Session | null };
    if (data.session === null) return { state: "signed-out" };
    return data.session
      ? { state: "signed-in", session: data.session }
      : UNKNOWN;
  } catch {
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
