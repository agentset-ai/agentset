import { defineConfig } from "vitest/config";

import { contractProject } from "./vitest.shared";

export default defineConfig({
  ...contractProject,
  test: {
    ...contractProject.test,
    // route handlers log every error response; show logs of failing tests only
    silent: "passed-only",
  },
});
