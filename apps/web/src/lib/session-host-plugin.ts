import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

import type { SessionAccess } from "./session-host";
import {
  canUseSession,
  getSessionHost,
  HOSTING_SESSION_PATHS,
  isAppHost,
  normalizeHost,
} from "./session-host";

// RFC 6265 cookie name
const COOKIE_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;

// the cookie header without `name`; malformed pairs are dropped too, so the
// result parses the same way everywhere
const withoutCookie = (header: string, name: string) =>
  header
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => {
      const key = pair.slice(0, Math.max(pair.indexOf("="), 0));
      return COOKIE_NAME.test(key) && key !== name;
    })
    .join("; ");

/**
 * Stores the creating host on every session, and runs any auth call whose
 * session may not be used there (see `canUseSession`) without the session
 * cookie, so it behaves as signed out.
 *
 * `host` is the host the auth instance serves, or null for the server-side
 * instance, which serves app access only.
 */
export const sessionHost = ({ host }: { host: string | null }) => {
  const hostingHost =
    host && !isAppHost(normalizeHost(host)) ? normalizeHost(host) : null;

  const getAccess = (path: string): SessionAccess =>
    hostingHost && HOSTING_SESSION_PATHS.has(path)
      ? { scope: "hosting", host: hostingHost }
      : { scope: "app" };

  return {
    id: "session-host",
    schema: {
      session: {
        fields: {
          host: { type: "string", required: false, input: false },
        },
      },
    },
    init: () => ({
      options: {
        databaseHooks: {
          session: {
            create: {
              // eslint-disable-next-line @typescript-eslint/require-await
              before: async (session, ctx) => ({
                data: {
                  ...session,
                  host: getSessionHost(
                    host ??
                      ctx?.headers?.get("host") ??
                      ctx?.request?.headers.get("host"),
                  ),
                },
              }),
            },
            update: {
              // the host is set once, on create
              // eslint-disable-next-line @typescript-eslint/require-await
              before: async (data) => ("host" in data ? false : undefined),
            },
          },
        },
      },
    }),
    hooks: {
      before: [
        {
          matcher: () => true,
          handler: createAuthMiddleware(async (ctx) => {
            const cookieName = ctx.context.authCookies.sessionToken.name;
            const token = await ctx.getSignedCookie(
              cookieName,
              ctx.context.secret,
            );
            if (!token) return;

            const found = await ctx.context.internalAdapter.findSession(token);
            if (!found || canUseSession(found.session, getAccess(ctx.path))) {
              return;
            }

            const headers = new Headers(ctx.headers ?? ctx.request?.headers);
            headers.set(
              "cookie",
              withoutCookie(headers.get("cookie") ?? "", cookieName),
            );
            return { context: { headers } };
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
};
