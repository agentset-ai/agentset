import type { TestProjectInlineConfiguration } from "vitest/config";
import { defineConfig } from "vitest/config";

/** Webhook queries (Drizzle) and the org cache on the slot's PG + Redis. */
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

/** Integration only: needs the slot's services, see tooling/test-utils/README.md. */
export default defineConfig({
  test: {
    projects: [integration],
  },
});
