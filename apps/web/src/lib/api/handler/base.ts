import type { Organization } from "@agentset/db/types";

import type { ApiKeyInfo } from "../api-key";

export interface HandlerParams {
  req: Request;
  params: Record<string, string>;
  searchParams: Record<string, string>;
  organization: Pick<Organization, "id"> & ApiKeyInfo["organization"];
  apiScope: string;
  tenantId?: string;
  headers?: Record<string, string>;
}

/** What a framework passes a route handler besides the request (Next: params). */
export interface RouteContext {
  params?: Promise<Record<string, string> | undefined>;
}
