/**
 * The only place the e2e suite reads process.env, and the synthetic server
 * environment the app runs with under test. Every value is a placeholder:
 * outbound calls from the server go to the fakes server (fakes/preload.ts).
 */
import { fileURLToPath } from "node:url";

import { getHarnessConfig } from "@agentset/test-utils/config";
import { databaseUrl } from "@agentset/test-utils/pg";

export type E2ERegion = "us" | "eu";

const read = (name: string) => {
  const value = process.env[name];
  return value === undefined || value === "" ? undefined : value;
};

export const isCI = !!read("CI");

/** Deployment region the app under test is built for (`E2E_REGION`). */
export const region: E2ERegion = read("E2E_REGION") === "eu" ? "eu" : "us";

export type E2ETarget = "next" | "start";

const readTarget = (): E2ETarget => {
  const value = read("E2E_TARGET") ?? "next";
  if (value !== "next" && value !== "start") {
    throw new Error(`E2E_TARGET=${value}: expected next or start`);
  }
  return value;
};

/** App build under test: `next`, or the TanStack Start build (`start`). */
export const target = readTarget();

export const port = Number(read("E2E_PORT") ?? 3000);
export const fakesPort = Number(read("E2E_FAKES_PORT") ?? port + 1000);

/** Skip `next build` and reuse the last e2e build of the same config. */
export const skipBuild = read("E2E_SKIP_BUILD") === "1";

export const harness = getHarnessConfig();

export const e2eDatabase = `agentset_e2e_${harness.slot}_${region}`;
export const redisToken = region === "eu" ? "srh_test_w30" : "srh_test_w31";

/** Vercel Deployment Protection bypass, sent by the SDK suites when set. */
export const vercelBypassSecret = read("VERCEL_AUTOMATION_BYPASS_SECRET");

export const webRoot = fileURLToPath(new URL("../../", import.meta.url));

export const BETTER_AUTH_SECRET = "e2e-better-auth-secret-00000000000000000000";

/**
 * Refuses to hand out privileged test helpers (session minting, direct DB
 * writes) anywhere but a local/CI e2e run against a loopback database.
 */
export const assertE2EEnvironment = (what: string) => {
  const problems = [
    read("E2E") !== "1" && "E2E is not 1",
    read("VERCEL_ENV") && "VERCEL_ENV is set",
    read("VERCEL") && "VERCEL is set",
    !["127.0.0.1", "localhost"].includes(harness.pgHost) &&
      "the database is not on loopback",
  ].filter(Boolean);
  if (problems.length > 0) {
    throw new Error(`${what} is e2e-only (${problems.join(", ")})`);
  }
};

const appHost = `localhost:${port}`;
const appUrl = `http://${appHost}`;

/** Server env for `next build` + `next start` under test. */
export const serverEnv = (
  forRegion: E2ERegion = region,
): Record<string, string | undefined> => {
  const common = {
    NODE_ENV: "production",
    E2E: "1",
    PORT: String(port),
    NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_DEPLOYMENT_REGION: forRegion,
    NEXT_PUBLIC_APP_HOSTNAME: appHost,
    NEXT_PUBLIC_API_HOSTNAME: `api.localhost:${port}`,
    // Start: the e2e-only server function of the CSRF cases
    // (src/routes/__root.tsx), left out of every other build
    VITE_E2E: "1",

    DATABASE_URL: databaseUrl(harness, e2eDatabase),
    REDIS_URL: harness.srhUrl,
    REDIS_TOKEN: redisToken,

    BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: appUrl,
    GITHUB_CLIENT_ID: "e2e-github-client-id",
    GITHUB_CLIENT_SECRET: "e2e-github-client-secret",
    GOOGLE_CLIENT_ID: "e2e-google-client-id",
    GOOGLE_CLIENT_SECRET: "e2e-google-client-secret",
    RESEND_API_KEY: "re_e2e_placeholder",
    STRIPE_API_KEY: "sk_test_e2e_placeholder",
    STRIPE_WEBHOOK_SECRET: "whsec_e2e_placeholder",
    NEXT_PUBLIC_STRIPE_PUBLIC_KEY: "pk_test_e2e_placeholder",
    TRIGGER_SECRET_KEY: "tr_dev_e2e_placeholder",
    VERCEL_PROJECT_ID: "prj_e2e",
    VERCEL_TEAM_ID: "team_e2e",
    VERCEL_API_TOKEN: "vercel-e2e-token",
    TINYBIRD_API_KEY: "tinybird-e2e-key",
    TINYBIRD_API_URL: "https://tinybird.e2e.invalid",

    DEFAULT_PINECONE_API_KEY: "e2e-managed-pinecone-key",
    DEFAULT_PINECONE_HOST: "https://managed-old.pinecone.e2e.invalid",
    SECONDARY_PINECONE_API_KEY: "e2e-managed-pinecone-key-2",
    SECONDARY_PINECONE_HOST: "https://managed.pinecone.e2e.invalid",
    DEFAULT_TURBOPUFFER_API_KEY: "e2e-managed-turbopuffer-key",
    DEFAULT_AZURE_RESOURCE_NAME: "e2e-azure-resource",
    DEFAULT_AZURE_API_KEY: "e2e-azure-key",
    DEFAULT_COHERE_API_KEY: "e2e-cohere-key",
    DEFAULT_ZEROENTROPY_API_KEY: "e2e-zeroentropy-key",
    PARTITION_API_KEY: "e2e-partition-key",
    PARTITION_API_URL: "https://partition.e2e.invalid",

    S3_ACCESS_KEY: "e2e-access-key",
    S3_SECRET_KEY: "e2e-secret-key",
    S3_ENDPOINT: "https://s3.e2e.invalid",
    S3_BUCKET: "agentset-e2e",
    ASSETS_S3_BUCKET: "agentset-e2e-assets",
    ASSETS_S3_URL: "https://assets.e2e.invalid",
    IMAGES_S3_BUCKET: "agentset-e2e-images",
    // product analytics (US): the browser client through the app's proxy,
    // the server client, both answered by the fakes
    NEXT_PUBLIC_POSTHOG_KEY: "phc_e2e_placeholder",

    // keep the app's own env checks on, like a production start
    CI: undefined,
    SKIP_ENV_VALIDATION: undefined,
    VERCEL: undefined,
    VERCEL_ENV: undefined,
    VERCEL_URL: undefined,
    NEXT_PUBLIC_VERCEL_ENV: undefined,
  } satisfies Record<string, string | undefined>;

  if (forRegion === "us") return common;

  // a configuration the EU startup checks accept (@agentset/utils/region-guard)
  return {
    ...common,
    NEXT_PUBLIC_HOSTING_CNAME: "cname.e2e.test",
    APP_DOMAIN: appUrl,
    // pg applies `host` over the URL hostname: an EU-looking host that
    // connects to the local container
    DATABASE_URL: databaseUrl(harness, e2eDatabase, { euHostname: true }),
    S3_ENDPOINT: "https://e2e.eu.r2.cloudflarestorage.com",
    DEFAULT_COHERE_BASE_URL:
      "https://agentset-e2e.services.ai.azure.com/providers/cohere",
    GOOGLE_CLIENT_ID: undefined,
    GOOGLE_CLIENT_SECRET: undefined,
    TINYBIRD_API_KEY: undefined,
    TINYBIRD_API_URL: undefined,
    DEFAULT_PINECONE_API_KEY: undefined,
    DEFAULT_PINECONE_HOST: undefined,
    SECONDARY_PINECONE_API_KEY: undefined,
    SECONDARY_PINECONE_HOST: undefined,
    DEFAULT_TURBOPUFFER_API_KEY: undefined,
    DEFAULT_ZEROENTROPY_API_KEY: undefined,
    NEXT_PUBLIC_POSTHOG_KEY: undefined,
  };
};

/** process.env with the given overrides applied (undefined removes). */
export const childEnv = (
  overrides: Record<string, string | undefined>,
): NodeJS.ProcessEnv => {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...process.env, ...overrides })) {
    if (value !== undefined) env[key] = value;
  }
  return env as NodeJS.ProcessEnv;
};
