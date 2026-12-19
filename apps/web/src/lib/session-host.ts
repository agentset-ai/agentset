import { APP_HOSTNAMES } from "./constants";

// Every session records the host it was created on. Sessions created on an
// app host work everywhere, as before. Sessions created on a hosting custom
// domain are bound to that host: they open the public pages and APIs of the
// hosting served there, and nothing else.

// deployment URLs (*.vercel.app) are routed like app hosts, see middleware parse()
export const isAppHost = (host: string) =>
  APP_HOSTNAMES.has(host) || host.endsWith(".vercel.app");

export const normalizeHost = (host: string) => host.trim().toLowerCase();

// the value stored on a new session
export const getSessionHost = (host: string | null | undefined) =>
  (host && normalizeHost(host)) || null;

// where a session is being used
export type SessionAccess =
  // dashboard, tRPC, account and organization endpoints, internal routes
  | { scope: "app" }
  // public pages and APIs of the hosting served on `host`
  | { scope: "hosting"; host: string };

// auth endpoints a hosting site calls with its own session
export const HOSTING_SESSION_PATHS: ReadonlySet<string> = new Set([
  "/get-session",
  "/sign-out",
]);

// whether `host` serves the hosting with this custom domain
export const isHostingDomainHost = (
  domain: string | null | undefined,
  host: string,
) =>
  !!domain &&
  normalizeHost(host).replace(/^www\./, "") === normalizeHost(domain);

/** Decides whether a session may be used for an access. */
export const canUseSession = (session: object, access: SessionAccess) => {
  const host = "host" in session ? session.host : undefined;

  // created before sessions recorded their host
  if (host === null) return true;

  // the host wasn't loaded with the session
  if (typeof host !== "string") return false;

  const sessionHost = normalizeHost(host);
  if (isAppHost(sessionHost)) return true;

  return (
    access.scope === "hosting" && normalizeHost(access.host) === sessionHost
  );
};
