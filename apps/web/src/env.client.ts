import { createEnv } from "@t3-oss/env-core";
import { z } from "zod/v4";

/** Variables the browser bundle reads. Server code imports `./env.server`. */
export const env = createEnv({
  clientPrefix: "NEXT_PUBLIC_",
  client: {
    NEXT_PUBLIC_APP_NAME: z.string().optional().default("Agentset"),
    NEXT_PUBLIC_APP_SHORT_DOMAIN: z.string().optional().default("agentset.ai"),
    NEXT_PUBLIC_DEPLOYMENT_REGION: z
      .enum(["us", "eu"])
      .optional()
      .default("us"),
    NEXT_PUBLIC_APP_HOSTNAME: z.string().optional(),
    NEXT_PUBLIC_API_HOSTNAME: z.string().optional(),
    NEXT_PUBLIC_HOSTING_CNAME: z.string().optional(),

    NEXT_PUBLIC_VERCEL_ENV: z
      .enum(["development", "preview", "production"])
      .optional()
      .default("development"),
    NEXT_PUBLIC_POSTHOG_KEY: z.string().optional(),
  },
  shared: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
  },
  // literal accesses: the build inlines NEXT_PUBLIC_* only in this form
  runtimeEnvStrict: {
    NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
    NEXT_PUBLIC_APP_SHORT_DOMAIN: process.env.NEXT_PUBLIC_APP_SHORT_DOMAIN,
    NEXT_PUBLIC_DEPLOYMENT_REGION: process.env.NEXT_PUBLIC_DEPLOYMENT_REGION,
    NEXT_PUBLIC_APP_HOSTNAME: process.env.NEXT_PUBLIC_APP_HOSTNAME,
    NEXT_PUBLIC_API_HOSTNAME: process.env.NEXT_PUBLIC_API_HOSTNAME,
    NEXT_PUBLIC_HOSTING_CNAME: process.env.NEXT_PUBLIC_HOSTING_CNAME,
    NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    NODE_ENV: process.env.NODE_ENV,
  },
  skipValidation: process.env.SKIP_ENV_VALIDATION === "1",
  emptyStringAsUndefined: true,
});
