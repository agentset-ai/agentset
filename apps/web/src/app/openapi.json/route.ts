import { NextResponse } from "next/server";

import { createOpenApiDocument } from "@agentset/api-contract/openapi";

export const dynamic = "force-static";

export const GET = async () => {
  const openapiDocument = createOpenApiDocument();
  return NextResponse.json(openapiDocument);
};
