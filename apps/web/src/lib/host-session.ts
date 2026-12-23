import { logError } from "@agentset/utils";

import type { Session } from "./auth-types";

export type HostSession =
  | { state: "signed-in"; session: Session }
  // the cookie has no usable session (bad signature, expired, deleted)
  | { state: "signed-out" }
  // the lookup failed; nothing is known about the cookie
  | { state: "unknown" };

const UNKNOWN: HostSession = { state: "unknown" };

const isSession = (value: unknown): value is Session =>
  typeof value === "object" &&
  value !== null &&
  "session" in value &&
  typeof value.session === "object" &&
  value.session !== null &&
  "user" in value &&
  typeof value.user === "object" &&
  value.user !== null;

/**
 * The session of the request's cookies on `host`, resolved in process with
 * the auth instance of that host, since custom domain sessions only work
 * there. Used by the app entry rules and hosting pages.
 */
export const getHostSession = async (
  loadSessionForHost: (headers: Headers, host: string) => Promise<unknown>,
  headers: Headers,
  host: string | null | undefined,
): Promise<HostSession> => {
  if (!host) return UNKNOWN;

  try {
    // only an explicit null means signed out; anything else unexpected is
    // unknown, as the session route answered before L3-01
    const session: unknown = await loadSessionForHost(headers, host);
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
export const SESSION_COOKIES = [
  "better-auth.session_token",
  "better-auth-session_token",
].flatMap((name) => [`__Secure-${name}`, name]);

// attributes that delete a session cookie
export const DELETED_COOKIE = {
  path: "/",
  maxAge: 0,
  // required to touch `__Secure-` cookies
  secure: true,
  httpOnly: true,
  sameSite: "lax",
} as const;
