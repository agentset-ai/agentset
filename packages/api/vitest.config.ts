import type { TestProjectInlineConfiguration } from "vitest/config";
import { defineConfig } from "vitest/config";

const unit = {
  extends: true,
  test: {
    name: "api",
    environment: "node",
    include: ["test/**/*.test.ts"],
    exclude: [
      "test/authz/**",
      "test/contract/**",
      "test/integration/**",
      "**/node_modules/**",
    ],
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
 * G-contract: the public API goldens (US + EU, both mounts) replayed
 * in-process against the REST handler, on the slot's PG + Redis.
 */
const contract = {
  extends: true,
  test: {
    name: "contract",
    environment: "node",
    include: ["test/contract/**/*.test.ts"],
    globalSetup: ["@agentset/test-utils/vitest/global-setup"],
    setupFiles: ["@agentset/test-utils/vitest/setup"],
    pool: "forks",
    // replay walks every case in order; one worker per file
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
} satisfies TestProjectInlineConfiguration;

/** Scripts against the slot's harness Postgres (repair-b11.ts). */
const integration = {
  extends: true,
  test: {
    name: "integration",
    environment: "node",
    include: ["test/integration/**/*.test.ts"],
    globalSetup: ["@agentset/test-utils/vitest/global-setup"],
    setupFiles: ["@agentset/test-utils/vitest/setup"],
    pool: "forks",
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
} satisfies TestProjectInlineConfiguration;

/**
 * `vitest run --project api` (bun run test) needs nothing running; authz,
 * contract and integration need the slot's services, see
 * tooling/test-utils/README.md.
 */
export default defineConfig({
  // tsconfig sets jsx: preserve; services import the email templates. The
  // harness loads code with NODE_ENV=production, where React's dev JSX
  // runtime has no jsxDEV, so emit production JSX calls.
  oxc: { jsx: { runtime: "automatic", development: false } },
  test: {
    // services log the errors they map; show logs of failing tests only
    silent: "passed-only",
    projects: [unit, authz, contract, integration],
  },
});
