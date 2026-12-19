import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod/v4";

import { env as apiEnv } from "@agentset/api/env";
import { env as emailsEnv } from "@agentset/emails/env";
import { env as engineEnv } from "@agentset/engine/env";
import { env as storageEnv } from "@agentset/storage/env";
import { env as stripeEnv } from "@agentset/stripe/env";
import {
  enforceEuConfig,
  getEuWebConfigIssues,
} from "@agentset/utils/region-guard";

const skipValidation =
  !!process.env.CI || process.env.npm_lifecycle_event === "lint";

export const env = createEnv({
  extends: [apiEnv, engineEnv, storageEnv, stripeEnv, emailsEnv],
  shared: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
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
  server: {
    DATABASE_URL: z.url(),

    BETTER_AUTH_SECRET: z.string(),
    BETTER_AUTH_URL: z.url(),

    // shared by the proxy and the /api/middleware/* routes only
    INTERNAL_MIDDLEWARE_SECRET: z
      .string()
      .min(32)
      .refine((value) => value !== process.env.BETTER_AUTH_SECRET, {
        message: "must differ from BETTER_AUTH_SECRET",
      }),

    GITHUB_CLIENT_ID: z.string(),
    GITHUB_CLIENT_SECRET: z.string(),

    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_CLIENT_SECRET: z.string().optional(),

    STRIPE_WEBHOOK_SECRET: z.string(),

    TRIGGER_SECRET_KEY: z.string(),

    VERCEL_REGION: z.string().optional(),
    VERCEL_URL: z.string().optional(),
    VERCEL_AUTOMATION_BYPASS_SECRET: z.string().optional(),
    PORT: z.string().optional(),
  },
  client: {},
  runtimeEnv: {
    NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
    NEXT_PUBLIC_APP_SHORT_DOMAIN: process.env.NEXT_PUBLIC_APP_SHORT_DOMAIN,
    NEXT_PUBLIC_DEPLOYMENT_REGION: process.env.NEXT_PUBLIC_DEPLOYMENT_REGION,
    NEXT_PUBLIC_APP_HOSTNAME: process.env.NEXT_PUBLIC_APP_HOSTNAME,
    NEXT_PUBLIC_API_HOSTNAME: process.env.NEXT_PUBLIC_API_HOSTNAME,
    NEXT_PUBLIC_HOSTING_CNAME: process.env.NEXT_PUBLIC_HOSTING_CNAME,
    NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,

    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    INTERNAL_MIDDLEWARE_SECRET: process.env.INTERNAL_MIDDLEWARE_SECRET,

    GITHUB_CLIENT_ID: process.env.GITHUB_CLIENT_ID,
    GITHUB_CLIENT_SECRET: process.env.GITHUB_CLIENT_SECRET,

    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,

    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,

    TRIGGER_SECRET_KEY: process.env.TRIGGER_SECRET_KEY,

    VERCEL_REGION: process.env.VERCEL_REGION,
    VERCEL_URL: process.env.VERCEL_URL,
    VERCEL_AUTOMATION_BYPASS_SECRET:
      process.env.VERCEL_AUTOMATION_BYPASS_SECRET,
    PORT: process.env.PORT,
  },
  skipValidation,
  emptyStringAsUndefined: true,
});

if (!skipValidation) {
  enforceEuConfig(() =>
    getEuWebConfigIssues({
      ...process.env,
      // Vercel only exposes this at build time; the literal access is inlined
      NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV,
    }),
  );
}
