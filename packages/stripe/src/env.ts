import { createEnv } from "@t3-oss/env-core";
import { z } from "zod/v4";

const skipValidation = process.env.SKIP_ENV_VALIDATION === "1";

export const env = createEnv({
  server: {
    STRIPE_API_KEY: z.string(),
    NODE_ENV: z
      .enum(["development", "production", "preview"])
      .default("development"),
  },
  clientPrefix: "NEXT_PUBLIC_",
  client: {
    // only used by the browser client (not by background jobs)
    NEXT_PUBLIC_STRIPE_PUBLIC_KEY: z.string().optional(),
  },
  // literal accesses: the build inlines NEXT_PUBLIC_* only in this form
  runtimeEnvStrict: {
    NODE_ENV: process.env.NODE_ENV,
    STRIPE_API_KEY: process.env.STRIPE_API_KEY,
    NEXT_PUBLIC_STRIPE_PUBLIC_KEY: process.env.NEXT_PUBLIC_STRIPE_PUBLIC_KEY,
  },
  skipValidation,
});
