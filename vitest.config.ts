import { defineConfig } from "vitest/config";

// Runs every package's suite at once (`bun run test:coverage`, which skips the
// web integration and contract projects; they need the test services).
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
