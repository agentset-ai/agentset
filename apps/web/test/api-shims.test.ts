import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * L2-03 moved this code to packages/api and left a re-export at each old
 * path; L2-15 deleted them once imports pointed at @agentset/api. A patch
 * made against an old file conflicts with the deletion; resolving it with
 * "theirs" brings a stale full copy back, and web would then run code that
 * packages/api no longer has. Port such patches to packages/api instead.
 */
const MOVED = [
  "lib/agentic-search/prompts.ts",
  "lib/analytics-server.ts",
  "lib/api/api-key-region.ts",
  "lib/api/api-key.ts",
  "lib/api/hosting-limits.ts",
  "lib/api/rate-limit.ts",
  "lib/api/tenant.ts",
  "lib/api/usage.ts",
  "lib/domains/add-domain.ts",
  "lib/domains/get-config-response.ts",
  "lib/domains/get-domain-response.ts",
  "lib/domains/remove-domain.ts",
  "lib/domains/utils.ts",
  "lib/domains/verify-domain.ts",
  "lib/hosting-access.ts",
  "lib/log.ts",
  "lib/upload-limits.ts",
  "lib/webhook/create-webhook.ts",
  "lib/webhook/emit.ts",
  "lib/webhook/get-webhooks.ts",
  "lib/webhook/sample-events/payload.ts",
  "lib/webhook/secret.ts",
  "lib/webhook/transform.ts",
  "lib/webhook/update-webhook.ts",
  "lib/webhook/validate-webhook.ts",
  "services/api-key/create.ts",
  "services/documents/delete.ts",
  "services/hosting/enable.ts",
  "services/hosting/get.ts",
  "services/hosting/member.ts",
  "services/hosting/update.ts",
  "services/ingest-jobs/create.ts",
  "services/ingest-jobs/delete.ts",
  "services/namespaces/create.ts",
  "services/namespaces/delete.ts",
  "services/namespaces/mask.ts",
  "services/namespaces/validate.ts",
  "services/organizations/delete.ts",
  "services/pagination.ts",
  "services/uploads.ts",
  // the shim that also kept the raw routes' error response helper
  "lib/api/errors.ts",
];

const src = fileURLToPath(new URL("../src", import.meta.url));

describe("code moved to packages/api", () => {
  it.each(MOVED)("%s stays out of apps/web", (file) => {
    expect(existsSync(path.join(src, file))).toBe(false);
  });
});
