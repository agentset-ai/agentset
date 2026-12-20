import { defineConfig } from "vitest/config";

// Runs every package's suite at once (`bun run test:coverage`, which skips the
// web integration and contract projects and api authz; they need the test
// services).
// Per-package runs (`bun run test` via turbo) use each package's own config.
export default defineConfig({
  test: {
    projects: [
      "apps/web",
      "packages/api",
      "packages/api-contract",
      "packages/db",
      "packages/engine",
      "packages/jobs",
    ],
    coverage: {
      provider: "v8",
      // matched against paths relative to each project's root
      include: ["src/**"],
      reporter: ["text-summary", "json-summary", "lcov"],
      reportsDirectory: "coverage",
    },
  },
});
