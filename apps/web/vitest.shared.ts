import { fileURLToPath } from "node:url";
import type { UserWorkspaceConfig } from "vitest/config";

/**
 * Test projects of the web app. Each has its own config file today
 * (vitest.config.ts, vitest.integration.config.ts, vitest.contract.config.ts)
 * so `vitest run` stays unit-only; on Vitest 5 they become `test.projects`
 * entries selected with `--project` (root-level options such as `silent`
 * stay in the root config).
 */
const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)) };

/** Integration-style projects need the slot's PG + Redis (tooling/test-utils). */
const harness = {
  environment: "node",
  globalSetup: ["@agentset/test-utils/vitest/global-setup"],
  setupFiles: ["@agentset/test-utils/vitest/setup"],
  pool: "forks",
  testTimeout: 30_000,
  hookTimeout: 120_000,
} satisfies UserWorkspaceConfig["test"];

export const unitProject = {
  resolve: { alias },
  test: {
    name: "unit",
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: ["test/integration/**", "test/contract/**", "**/node_modules/**"],
  },
} satisfies UserWorkspaceConfig;

export const integrationProject = {
  resolve: { alias },
  test: {
    ...harness,
    name: "integration",
    include: ["test/integration/**/*.test.ts"],
  },
} satisfies UserWorkspaceConfig;

export const contractProject = {
  resolve: { alias },
  test: {
    ...harness,
    name: "contract",
    include: ["test/contract/**/*.test.ts"],
    // record and replay walk every case in order; one worker per file
    testTimeout: 60_000,
  },
} satisfies UserWorkspaceConfig;
