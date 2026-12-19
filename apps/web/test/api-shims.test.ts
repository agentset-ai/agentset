import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * L2-03 left a re-export at each old path of code moved to packages/api.
 * A patch made against the old file conflicts with the shim; resolving it
 * with "theirs" brings the full copy back, and web would then run code that
 * packages/api no longer has. Port such patches to packages/api instead.
 * A shim may be deleted once nothing imports it; it may not grow back.
 */
const SHIMS = [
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
  "services/hosting/delete.ts",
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
];

/** Keeps the Next response helper next to the re-export. */
const ERRORS_SHIM = "lib/api/errors.ts";

const MARKER = "// Temporary shim (L2-03)";
const src = fileURLToPath(new URL("../src", import.meta.url));
const read = (file: string) => readFileSync(path.join(src, file), "utf8");
const codeLines = (text: string) =>
  text.split("\n").filter((line) => line.trim() && !line.startsWith("//"));

describe("packages/api shims", () => {
  const present = (file: string) => existsSync(path.join(src, file));

  it.each(SHIMS.filter(present))("%s only re-exports @agentset/api", (file) => {
    const text = read(file);
    expect(text.startsWith(MARKER)).toBe(true);
    expect(codeLines(text)).toEqual([
      expect.stringMatching(/^export \* from "@agentset\/api\/[\w/-]+";$/),
    ]);
  });

  it(`${ERRORS_SHIM} only adds handleAndReturnErrorResponse`, () => {
    if (!present(ERRORS_SHIM)) return;
    const exports = codeLines(read(ERRORS_SHIM)).filter((line) =>
      line.startsWith("export "),
    );
    expect(exports).toEqual([
      'export * from "@agentset/api/errors";',
      "export function handleAndReturnErrorResponse(",
    ]);
  });

  it("lists every shim", () => {
    const marked = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file))
      .filter((file) => read(file).includes(MARKER))
      .map((file) => file.split(path.sep).join("/"))
      .sort();
    expect(marked).toEqual([...SHIMS, ERRORS_SHIM].filter(present).sort());
  });
});
