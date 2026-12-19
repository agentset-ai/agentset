/**
 * Hosts and URLs of the app under test, all built from E2E_PORT so two
 * worktree slots can run the suite side by side.
 */
import { fakesPort, port, region } from "./env";

export { port, region };

export const HOSTS = {
  app: `localhost:${port}`,
  /** `app.<short domain>` is an app host on every deployment */
  appProd: "app.agentset.ai",
  api: `api.localhost:${port}`,
  apiProd: "api.agentset.ai",
  /** custom domain of the public hosting (seeded `Domain.slug`, port included) */
  publicDomain: `acme.localhost:${port}`,
  /** custom domain of the protected hosting */
  protectedDomain: `secret.localhost:${port}`,
  /** a custom domain outside *.localhost (Node maps *.e2e.test to loopback) */
  plainDomain: `docs.e2e.test:${port}`,
  unknownDomain: `unknown.e2e.test:${port}`,
  preview: "agentset-git-main-e2e.vercel.app",
} as const;

export const APP_URL = `http://${HOSTS.app}`;
export const API_URL = `http://${HOSTS.api}`;
export const FAKES_URL = `http://127.0.0.1:${fakesPort}`;

/** Both public API mounts the SDKs are pointed at. */
export const SDK_BASE_URLS = {
  apiHost: API_URL,
  appHost: `${APP_URL}/api`,
} as const;

export const SESSION_COOKIE = "__Secure-better-auth.session_token";

export const API_KEY_PREFIX = region === "eu" ? "agentset_eu_" : "agentset_";

/** Fake object storage the app is configured with (fakes/services.ts). */
export const S3 = {
  host: region === "eu" ? "e2e.eu.r2.cloudflarestorage.com" : "s3.e2e.invalid",
  bucket: "agentset-e2e",
  /** presigned URLs on either base, path or virtual-host style */
  urlPattern:
    /^https:\/\/([^/]+\.)?(s3\.e2e\.invalid|e2e\.eu\.r2\.cloudflarestorage\.com)\//,
} as const;
