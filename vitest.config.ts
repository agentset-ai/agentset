import { defineConfig } from "vitest/config";

// Runs every package's suite at once (`bun run test:coverage`).
// Per-package runs (`bun run test` via turbo) use each package's own config.
export default defineConfig({
  test: {
    projects: ["apps/web", "packages/engine", "packages/jobs"],
    coverage: {
      provider: "v8",
      include: ["apps/*/src/**", "packages/*/src/**"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
    },
  },
});
