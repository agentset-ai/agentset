import { createEnv } from "@t3-oss/env-core";
import { z } from "zod/v4";

const skipValidation = process.env.SKIP_ENV_VALIDATION === "1";

export const env = createEnv({
  server: {
    RESEND_API_KEY: z.string().min(1),
    APP_DOMAIN: z.url().optional(),
  },
  runtimeEnvStrict: {
    APP_DOMAIN: process.env.APP_DOMAIN,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
  },
  skipValidation,
  emptyStringAsUndefined: true,
});
