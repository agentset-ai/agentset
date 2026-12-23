import type { TestProjectInlineConfiguration } from "vitest/config";
import { defineConfig } from "vitest/config";

const unit = {
  extends: true,
  test: {
    name: "jobs",
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: ["test/integration/**", "**/node_modules/**"],
    // each test re-imports @agentset/jobs after vi.resetModules(); a cold
    // import on a busy CI runner can pass the 5 s default
    testTimeout: 30_000,
  },
} satisfies TestProjectInlineConfiguration;

/** The run's database clients on the slot's harness Postgres. */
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
 * `vitest run --project jobs` (bun run test) needs nothing running;
 * integration needs the slot's services, see tooling/test-utils/README.md.
 */
export default defineConfig({
  // tsconfig sets jsx: preserve; tasks import and render the email
  // templates. Production JSX: the harness env sets NODE_ENV=production,
  // where react/jsx-dev-runtime has no jsxDEV
  oxc: { jsx: { runtime: "automatic", development: false } },
  test: {
    projects: [unit, integration],
  },
});
