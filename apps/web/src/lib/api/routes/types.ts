import type { GetSessionForHost } from "../hosting-auth";
import type { GetAppSession } from "../session";

/**
 * The session lookups of a framework's auth module (lib/auth.ts on Next,
 * lib/start/auth.ts on Start) that the raw route handlers use.
 */
export interface RouteAuth {
  getAppSession: GetAppSession;
  getSessionForHost: GetSessionForHost;
}
