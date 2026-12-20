import type { TestProjectInlineConfiguration } from "vitest/config";
import { defineConfig } from "vitest/config";

const unit = {
  extends: true,
  test: {
    name: "unit",
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: ["test/integration/**", "**/node_modules/**"],
  },
} satisfies TestProjectInlineConfiguration;

/**
 * Drizzle runtime suites (RQBv2 semantics, hazard rules R1–R10, better-auth
 * adapter) on the slot's harness Postgres; CI runs them in UTC and
 * Africa/Cairo.
 */
const integration = {
  extends: true,
  test: {
    name: "integration",
    environment: "node",
    include: ["test/integration/**/*.test.ts"],
    globalSetup: ["@agentset/test-utils/vitest/global-setup"],
    setupFiles: ["@agentset/test-utils/vitest/setup"],
    pool: "forks",
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
} satisfies TestProjectInlineConfiguration;

/**
 * `vitest run --project unit` (bun run test) needs nothing running;
 * integration needs the slot's services, see tooling/test-utils/README.md.
 * The root config sees them as `@agentset/db (unit|integration)`, so the
 * node22 job's `!*(integration)` skips the integration project.
 */
export default defineConfig({
  test: {
    silent: "passed-only",
    projects: [unit, integration],
  },
});
