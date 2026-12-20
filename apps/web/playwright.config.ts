/**
 * E2E (G-e2e) and SDK compat (G-sdk) against a production build of the app
 * on E2E_PORT, with every external service faked (e2e/fakes).
 *
 *   source tooling/test-utils/scripts/wt-env.sh <slot>   # ports per worktree
 *   docker compose -f tooling/test-utils/compose.yml up -d --wait
 *   bun run e2e                     # all specs except the SDK suites
 *   bun run e2e -- --grep @smoke    # quick
 *   bun run e2e:sdk                 # TS agentset@1.9.1 + Python agentset 0.7.1, 0.8.0
 *   E2E_REGION=eu bun run e2e -- --grep @smoke
 *   E2E_TARGET=start bun run e2e -- --grep @start   # TanStack Start build
 *
 * Tags: @smoke @api @auth @hosting @org @billing @webhooks @namespace @start
 */
import { defineConfig, devices } from "@playwright/test";

import { APP_URL, FAKES_URL } from "./e2e/support/config";
import { fakesPort, isCI, port, region, target } from "./e2e/support/env";

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e/.results",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: isCI ? 2 : 4,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  // CI uploads the HTML report (with failure traces) only when a run fails
  reporter: [
    ...(isCI ? ([["github"]] as const) : []),
    ["list"],
    ["html", { open: "never", outputFolder: "./e2e/.report" }],
  ],
  metadata: { region, port, target },
  use: {
    baseURL: APP_URL,
    // traces and screenshots only for failures; never for the SDK suites,
    // which carry API keys in headers
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: ["sdk/**"],
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: {
          // custom domains outside *.localhost (Chromium maps *.localhost itself)
          args: [`--host-resolver-rules=MAP *.e2e.test 127.0.0.1`],
        },
      },
    },
    {
      name: "sdk",
      testMatch: ["sdk/**/*.spec.ts"],
      use: { trace: "off", screenshot: "off" },
    },
  ],
  webServer: [
    {
      command: "bun e2e/fakes/server.ts",
      url: `${FAKES_URL}/__fakes/health`,
      reuseExistingServer: !isCI,
      stdout: "pipe",
      env: { E2E_PORT: String(port), E2E_FAKES_PORT: String(fakesPort) },
    },
    {
      command: "bun e2e/scripts/serve.ts",
      url: `${APP_URL}/api/health`,
      reuseExistingServer: !isCI,
      timeout: 600_000,
      stdout: "pipe",
      gracefulShutdown: { signal: "SIGTERM", timeout: 10_000 },
      env: {
        E2E: "1",
        E2E_REGION: region,
        E2E_PORT: String(port),
        E2E_TARGET: target,
      },
    },
  ],
});
