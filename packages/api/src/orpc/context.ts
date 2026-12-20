import type {
  RequestHeadersPluginContext,
  ResponseHeadersPluginContext,
} from "@orpc/server/plugins";

import type { MemberRole } from "@agentset/api-contract";
import type { Namespace } from "@agentset/db/types";

import type { ApiKeyInfo } from "../api-key";

export type Transport = "rest" | "rpc";
export type AuthMethod = "apiKey" | "session";

/** The signed-in user, as the mount resolved it (app sessions only). */
export interface AppSessionInfo {
  user: { id: string; email: string };
  session: { id: string };
}

/** The same shape for both principals. */
export type Organization = { id: string } & ApiKeyInfo["organization"];

export type Principal =
  | {
      kind: "apiKey";
      apiKey: string;
      scope: string;
      organization: Organization;
    }
  | {
      kind: "session";
      user: AppSessionInfo["user"];
      sessionId: string;
    };

/**
 * Written by the middleware as it learns who is calling; read by the error
 * log and the `api_request` event, which run outside the procedure.
 */
export interface RequestLog {
  routeName?: string;
  organization?: Organization;
  namespaceId?: string;
  tenantId?: string;
}

/** What a mount passes to the handlers for each request. */
export interface BaseContext
  extends RequestHeadersPluginContext, ResponseHeadersPluginContext {
  transport: Transport;
  /** Credentials this transport accepts: REST takes API keys, RPC sessions. */
  allowedAuth: readonly AuthMethod[];
  /** Memoized per request by the mount; null when signed out. */
  getSession: () => Promise<AppSessionInfo | null>;
  /** REST: the request as received, for the legacy body decoder. */
  rawRequest?: Request;
  /**
   * RPC: the dashboard's origin, as the mount knows it (`https://app.…`).
   * Billing builds Stripe return URLs on it and accepts no other (S-7).
   */
  appBaseUrl?: string;
  requestLog: RequestLog;
}

export interface AuthContext {
  principal: Principal;
}

export interface TenantContext {
  /** `x-tenant-id`; undefined = no tenant filter. */
  tenantId: string | undefined;
}

export interface ScopeContext {
  organization: Organization;
  /** The ACTIVE namespace of `{namespaceId}`; undefined on org-level procedures. */
  namespace: Namespace | undefined;
  /** The session caller's role in `organization`; undefined for API keys. */
  role: MemberRole | undefined;
}

/** The context every public procedure handler receives. */
export type ProcedureContext = BaseContext &
  AuthContext &
  TenantContext &
  ScopeContext;

/** Who an output is for: the mappers mask by principal and role. */
export type Viewer = Pick<ProcedureContext, "principal" | "role">;
