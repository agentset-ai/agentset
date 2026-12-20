import type { GetSessionForHost } from "../hosting-auth";
import type { GetAppSession } from "../session";

/**
 * The session lookups of the auth module (lib/auth.ts) that the raw route
 * handlers use.
 */
export interface RouteAuth {
  getAppSession: GetAppSession;
  getSessionForHost: GetSessionForHost;
}
