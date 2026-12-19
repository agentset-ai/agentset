import type { NextResponse } from "next/server";

// better-auth session cookies, with and without the secure prefix
const SESSION_COOKIES = [
  "better-auth.session_token",
  "better-auth.session_data",
  "better-auth.dont_remember",
];

// Expires the session cookies on `response`. Used when a request carries a
// session cookie that no longer resolves to a session, so the browser stops
// sending it instead of bouncing between the login page and the app.
export const clearSessionCookies = (response: NextResponse) => {
  for (const name of SESSION_COOKIES) {
    for (const cookie of [name, `__Secure-${name}`]) {
      response.cookies.set({
        name: cookie,
        value: "",
        expires: new Date(0),
        maxAge: 0,
        path: "/",
        secure: cookie.startsWith("__Secure-") || undefined,
        httpOnly: true,
        sameSite: "lax",
      });
    }
  }
  return response;
};
