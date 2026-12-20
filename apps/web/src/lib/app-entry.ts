/**
 * The app host's entry rules (R:NAS §3.8 A1–A3), shared by the Next proxy
 * (lib/middleware/app.ts) and the TanStack Start request middleware
 * (lib/start/app-entry.server.ts). Path-mode hostings (`/a/*`) and static
 * files are routed before these rules. Framework-free.
 *
 * - A1: no session cookie → `/login`, except `/login*` and `/invitation*`.
 * - A2: a session on `/login*` → `/` (any `?r=` ignored).
 * - A3: `/` → the default organization, `/create-organization`, or
 *   `/login` without a usable session.
 *
 * Only `/` and `/login*` look the cookie up; a cookie with no session there
 * is deleted (never on a failed lookup), and `/login` renders instead of
 * sending a stale cookie back and forth.
 */
import type { Session } from "./auth-types";
import type { HostSession } from "./host-session";

export type AppEntry =
  | { action: "render"; clearCookie: boolean }
  | { action: "redirect"; location: string; clearCookie: boolean };

export interface AppEntryInput {
  /** the request's public pathname */
  path: string;
  hasSessionCookie: boolean;
  /** the session of the request's cookie on the request host */
  lookupSession: () => Promise<HostSession>;
  /** F3: the organization a signed-in user lands on */
  defaultOrganizationSlug: (session: Session) => Promise<string | null>;
}

const render = (clearCookie = false): AppEntry => ({
  action: "render",
  clearCookie,
});

const redirect = (location: string, clearCookie = false): AppEntry => ({
  action: "redirect",
  location,
  clearCookie,
});

export const isLoginPath = (path: string) => path.startsWith("/login");

export const resolveAppEntry = async ({
  path,
  hasSessionCookie,
  lookupSession,
  defaultOrganizationSlug,
}: AppEntryInput): Promise<AppEntry> => {
  const isLogin = isLoginPath(path);

  if (!hasSessionCookie) {
    return isLogin || path.startsWith("/invitation")
      ? render()
      : redirect("/login");
  }

  if (!isLogin && path !== "/") return render();

  // a cookie isn't a session: it may no longer resolve (bad signature,
  // expired or deleted session)
  const result = await lookupSession();
  if (result.state !== "signed-in") {
    const clearCookie = result.state === "signed-out";
    return isLogin ? render(clearCookie) : redirect("/login", clearCookie);
  }

  if (isLogin) return redirect("/");

  const slug = await defaultOrganizationSlug(result.session);
  return redirect(slug ? `/${slug}` : "/create-organization");
};

/** F3 for a session: its active organization while still a member. */
export const defaultOrganizationInput = (session: Session) => ({
  userId: session.user.id,
  activeOrganizationId: session.session.activeOrganizationId ?? null,
});
