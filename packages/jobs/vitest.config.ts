import { defineConfig } from "vitest/config";

export default defineConfig({
  // tsconfig sets jsx: preserve; tasks import the email templates
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    name: "jobs",
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
