import { createEnv } from "@t3-oss/env-core";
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

import { env as clientEnv } from "./env.client";

/**
 * Server-only (no clientPrefix: every read throws in the browser). Validated
 * on import, by `next build` too (next.config.ts), unless
 * SKIP_ENV_VALIDATION=1.
 */
const skipValidation = process.env.SKIP_ENV_VALIDATION === "1";

export const env = createEnv({
  extends: [clientEnv, apiEnv, engineEnv, storageEnv, stripeEnv, emailsEnv],
  shared: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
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
  runtimeEnvStrict: {
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,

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
