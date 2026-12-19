import { defineConfig } from "vitest/config";

import { integrationProject } from "./vitest.shared";

export default defineConfig({
  ...integrationProject,
  test: {
    ...integrationProject.test,
    // route handlers log every error response; show logs of failing tests only
    silent: "passed-only",
  },
});
