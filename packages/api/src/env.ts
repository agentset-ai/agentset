import { createEnv } from "@t3-oss/env-core";
import { z } from "zod/v4";

import { env as storageEnv } from "@agentset/storage/env";

// Same predicate as apps/web/src/env.ts, which validated these variables
// before they moved here (L3-02 switches every env to SKIP_ENV_VALIDATION).
const skipValidation =
  !!process.env.CI || process.env.npm_lifecycle_event === "lint";

export const env = createEnv({
  extends: [storageEnv],
  clientPrefix: "NEXT_PUBLIC_",
  client: {},
  shared: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    NEXT_PUBLIC_POSTHOG_KEY: z.string().optional(),
  },
  server: {
    REDIS_URL: z.url(),
    REDIS_TOKEN: z.string(),

    DISCORD_HOOK_ALERTS: z.url().optional(),
    DISCORD_HOOK_CRON: z.url().optional(),
    DISCORD_HOOK_SUBSCRIBERS: z.url().optional(),
    DISCORD_HOOK_ERRORS: z.url().optional(),

    VERCEL_PROJECT_ID: z.string(),
    VERCEL_TEAM_ID: z.string(),
    VERCEL_API_TOKEN: z.string(),
  },
  runtimeEnv: {
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_POSTHOG_KEY: process.env.NEXT_PUBLIC_POSTHOG_KEY,

    REDIS_URL: process.env.REDIS_URL,
    REDIS_TOKEN: process.env.REDIS_TOKEN,

    DISCORD_HOOK_ALERTS: process.env.DISCORD_HOOK_ALERTS,
    DISCORD_HOOK_CRON: process.env.DISCORD_HOOK_CRON,
    DISCORD_HOOK_SUBSCRIBERS: process.env.DISCORD_HOOK_SUBSCRIBERS,
    DISCORD_HOOK_ERRORS: process.env.DISCORD_HOOK_ERRORS,

    VERCEL_PROJECT_ID: process.env.VERCEL_PROJECT_ID,
    VERCEL_TEAM_ID: process.env.VERCEL_TEAM_ID,
    VERCEL_API_TOKEN: process.env.VERCEL_API_TOKEN,
  },
  skipValidation,
  emptyStringAsUndefined: true,
});
