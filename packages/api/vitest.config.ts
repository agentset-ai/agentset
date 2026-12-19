import type { TestProjectInlineConfiguration } from "vitest/config";
import { defineConfig } from "vitest/config";

const unit = {
  extends: true,
  test: {
    name: "api",
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: ["test/authz/**", "**/node_modules/**"],
  },
} satisfies TestProjectInlineConfiguration;

/** G-authz: every RPC procedure × principal, on the slot's PG + Redis. */
const authz = {
  extends: true,
  test: {
    name: "authz",
    environment: "node",
    include: ["test/authz/**/*.test.ts"],
    globalSetup: ["@agentset/test-utils/vitest/global-setup"],
    setupFiles: ["@agentset/test-utils/vitest/setup"],
    pool: "forks",
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
} satisfies TestProjectInlineConfiguration;

/**
 * `vitest run --project api` (bun run test) needs nothing running; authz
 * needs the slot's services, see tooling/test-utils/README.md.
 */
export default defineConfig({
  // tsconfig sets jsx: preserve; services import the email templates
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    // services log the errors they map; show logs of failing tests only
    silent: "passed-only",
    projects: [unit, authz],
  },
});
