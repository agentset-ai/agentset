import { fileURLToPath } from "node:url";
import type { TestProjectInlineConfiguration } from "vitest/config";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

/** Integration-style projects need the slot's PG + Redis (tooling/test-utils). */
const harness = {
  environment: "node",
  globalSetup: ["@agentset/test-utils/vitest/global-setup"],
  setupFiles: ["@agentset/test-utils/vitest/setup"],
  pool: "forks",
  testTimeout: 30_000,
  hookTimeout: 120_000,
} satisfies TestProjectInlineConfiguration["test"];

const unit = {
  extends: true,
  test: {
    name: "unit",
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: ["test/integration/**", "test/contract/**", "**/node_modules/**"],
  },
} satisfies TestProjectInlineConfiguration;

const integration = {
  extends: true,
  test: {
    ...harness,
    name: "integration",
    include: ["test/integration/**/*.test.ts"],
  },
} satisfies TestProjectInlineConfiguration;

const contract = {
  extends: true,
  test: {
    ...harness,
    name: "contract",
    include: ["test/contract/**/*.test.ts"],
    // record and replay walk every case in order; one worker per file
    testTimeout: 60_000,
  },
} satisfies TestProjectInlineConfiguration;

/**
 * `vitest run --project unit` (bun run test) needs nothing running;
 * integration and contract need the slot's services, see
 * tooling/test-utils/README.md.
 */
export default defineConfig({
  // tsconfig sets jsx: preserve for Next; tests need JSX compiled
  oxc: { jsx: { runtime: "automatic" } },
  resolve: { alias },
  test: {
    // route handlers log every error response; show logs of failing tests only
    silent: "passed-only",
    projects: [unit, integration, contract],
  },
});
