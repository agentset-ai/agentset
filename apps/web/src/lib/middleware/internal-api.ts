import type { NextRequest } from "next/server";
import { env } from "@/env.server";

import { APP_HOSTNAME } from "../constants";

export const INTERNAL_MIDDLEWARE_SECRET_HEADER = "x-agentset-middleware-secret";

const isPreviewDeployment = () =>
  env.NEXT_PUBLIC_VERCEL_ENV === "preview" && !!env.VERCEL_URL;

// the proxy always calls this deployment's own origin, never the request host
const getInternalMiddlewareOrigin = () => {
  if (env.NEXT_PUBLIC_VERCEL_ENV === "production") {
    return `https://${APP_HOSTNAME}`;
  }

  if (isPreviewDeployment()) return `https://${env.VERCEL_URL}`;

  return `http://localhost:${env.PORT ?? 3000}`;
};

// protected previews reject the self-fetch without the automation bypass
export const getPreviewBypassHeaders = (): Record<string, string> =>
  isPreviewDeployment() && env.VERCEL_AUTOMATION_BYPASS_SECRET
    ? { "x-vercel-protection-bypass": env.VERCEL_AUTOMATION_BYPASS_SECRET }
    : {};

export const getInternalMiddlewareHeaders = (req: NextRequest) => ({
  "Content-Type": "application/json",
  cookie: req.headers.get("cookie") ?? "",
  [INTERNAL_MIDDLEWARE_SECRET_HEADER]: env.INTERNAL_MIDDLEWARE_SECRET,
  ...getPreviewBypassHeaders(),
});

export const getInternalMiddlewareUrl = (path: string) =>
  `${getInternalMiddlewareOrigin()}${path}`;
