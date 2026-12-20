import type { NextRequest } from "next/server";

import type { Organization } from "@agentset/db";

import type { ApiKeyInfo } from "../api-key";

export interface HandlerParams {
  req: NextRequest;
  params: Record<string, string>;
  searchParams: Record<string, string>;
  organization: Pick<Organization, "id"> & ApiKeyInfo["organization"];
  apiScope: string;
  tenantId?: string;
  headers?: Record<string, string>;
}
