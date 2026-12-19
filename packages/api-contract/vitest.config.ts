import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "api-contract",
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
