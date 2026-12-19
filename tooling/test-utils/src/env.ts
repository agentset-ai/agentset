import type { HarnessConfig } from "./config";
import { getHarnessConfig, getWorkerId } from "./config";
import { databaseUrl, workerDatabaseName } from "./pg";
import { workerRedisToken } from "./redis";

type Env = Record<string, string | undefined>;

/**
 * Synthetic environment for in-process tests of the web app and packages.
 * Every value is a placeholder: no network call can reach a real service
 * (fakes intercept them, see ./fakes).
 */
export const baseTestEnv = (
  config: HarnessConfig = getHarnessConfig(),
  workerId = getWorkerId(),
): Env => ({
  NODE_ENV: "production",
  NEXT_PUBLIC_DEPLOYMENT_REGION: "us",

  DATABASE_URL: databaseUrl(config, workerDatabaseName(config, workerId)),
  REDIS_URL: config.srhUrl,
  REDIS_TOKEN: workerRedisToken(workerId),

  BETTER_AUTH_SECRET: "test-better-auth-secret-000000000000000000",
  BETTER_AUTH_URL: "http://localhost:3000",
  INTERNAL_MIDDLEWARE_SECRET: "test-internal-middleware-secret-0000000000",
  GITHUB_CLIENT_ID: "test-github-client-id",
  GITHUB_CLIENT_SECRET: "test-github-client-secret",
  GOOGLE_CLIENT_ID: "test-google-client-id",
  GOOGLE_CLIENT_SECRET: "test-google-client-secret",
  RESEND_API_KEY: "re_test_placeholder",
  STRIPE_API_KEY: "sk_test_placeholder",
  STRIPE_WEBHOOK_SECRET: "whsec_test_placeholder",
  NEXT_PUBLIC_STRIPE_PUBLIC_KEY: "pk_test_placeholder",
  TRIGGER_SECRET_KEY: "tr_test_placeholder",
  VERCEL_PROJECT_ID: "prj_test",
  VERCEL_TEAM_ID: "team_test",
  VERCEL_API_TOKEN: "vercel-test-token",
  NEXT_PUBLIC_POSTHOG_KEY: "phc_test_placeholder",
  TINYBIRD_API_KEY: "tinybird-test-key",
  TINYBIRD_API_URL: "https://tinybird.agentset.invalid",

  DEFAULT_PINECONE_API_KEY: "test-managed-pinecone-key",
  DEFAULT_PINECONE_HOST: "https://managed-old.pinecone.agentset.invalid",
  SECONDARY_PINECONE_API_KEY: "test-managed-pinecone-key-2",
  SECONDARY_PINECONE_HOST: "https://managed.pinecone.agentset.invalid",
  DEFAULT_TURBOPUFFER_API_KEY: "test-managed-turbopuffer-key",
  DEFAULT_AZURE_RESOURCE_NAME: "test-azure-resource",
  DEFAULT_AZURE_API_KEY: "test-azure-key",
  DEFAULT_COHERE_API_KEY: "test-cohere-key",
  DEFAULT_COHERE_BASE_URL: undefined,
  DEFAULT_ZEROENTROPY_API_KEY: "test-zeroentropy-key",
  PARTITION_API_KEY: "test-partition-key",
  PARTITION_API_URL: "https://partition.agentset.invalid",

  S3_ACCESS_KEY: "test-access-key",
  S3_SECRET_KEY: "test-secret-key",
  S3_ENDPOINT: "https://s3.agentset.invalid",
  S3_BUCKET: "agentset-test",
  ASSETS_S3_BUCKET: "agentset-test-assets",
  ASSETS_S3_URL: "https://assets.agentset.invalid",
  IMAGES_S3_BUCKET: "agentset-test-images",

  DISCORD_HOOK_ALERTS: undefined,
  DISCORD_HOOK_CRON: undefined,
  DISCORD_HOOK_SUBSCRIBERS: undefined,
  DISCORD_HOOK_ERRORS: undefined,
  VERCEL: undefined,
  VERCEL_ENV: undefined,
  VERCEL_URL: undefined,
  VERCEL_REGION: undefined,
  NEXT_PUBLIC_VERCEL_ENV: undefined,
  // CI jobs may set SKIP_ENV_VALIDATION=1; tests validate in every environment
  CI: undefined,
  SKIP_ENV_VALIDATION: undefined,
});

/**
 * Overrides that make a deployment-valid EU environment (the EU config
 * checks in @agentset/utils/region-guard pass).
 */
export const euTestEnvOverrides = (
  config: HarnessConfig = getHarnessConfig(),
  workerId = getWorkerId(),
): Env => ({
  NEXT_PUBLIC_DEPLOYMENT_REGION: "eu",
  NEXT_PUBLIC_APP_HOSTNAME: "app.eu.agentset.invalid",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.invalid",
  NEXT_PUBLIC_HOSTING_CNAME: "cname.eu.agentset.invalid",
  APP_DOMAIN: "https://app.eu.agentset.invalid",
  BETTER_AUTH_URL: "https://app.eu.agentset.invalid",
  // the EU check wants an EU database host; pg's `host` parameter points the
  // connection at the local container
  DATABASE_URL: databaseUrl(config, workerDatabaseName(config, workerId), {
    euHostname: true,
  }),
  S3_ENDPOINT: "https://test-account.eu.r2.cloudflarestorage.com",
  DEFAULT_COHERE_BASE_URL:
    "https://agentset-test.services.ai.azure.com/providers/cohere",
  GOOGLE_CLIENT_ID: undefined,
  GOOGLE_CLIENT_SECRET: undefined,
  NEXT_PUBLIC_POSTHOG_KEY: undefined,
  TINYBIRD_API_KEY: undefined,
  TINYBIRD_API_URL: undefined,
  DEFAULT_PINECONE_API_KEY: undefined,
  DEFAULT_PINECONE_HOST: undefined,
  SECONDARY_PINECONE_API_KEY: undefined,
  SECONDARY_PINECONE_HOST: undefined,
  DEFAULT_TURBOPUFFER_API_KEY: undefined,
  DEFAULT_ZEROENTROPY_API_KEY: undefined,
});

export const regionTestEnv = (region: "us" | "eu"): Env =>
  region === "eu"
    ? { ...baseTestEnv(), ...euTestEnvOverrides() }
    : baseTestEnv();

/** Writes the env into process.env (undefined deletes). */
export const applyEnv = (env: Env) => {
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
};
