import { defineConfig } from "vitest/config";

export default defineConfig({
  // tsconfig sets jsx: preserve; services import the email templates
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    name: "api",
    // services log the errors they map; show logs of failing tests only
    silent: "passed-only",
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
