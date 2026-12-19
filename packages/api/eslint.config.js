import baseConfig, { restrictEnvAccess } from "@agentset/eslint-config/base";

// Repeated here: a later no-restricted-imports entry replaces restrictEnvAccess's
const processEnv = {
  name: "process",
  importNames: ["env"],
  message:
    "Use `import { env } from './env'` instead to ensure validated types.",
};

// Moved code that still calls Next APIs (cache tags, after, NextRequest).
// The cache replacement (L2-04) and env-core everywhere (L3-02) remove them;
// shrink this list, never grow it.
const NEXT_SERVER_CODE = [
  "src/analytics.ts",
  "src/api-key.ts",
  "src/services/api-key/create.ts",
  "src/services/organizations/delete.ts",
  "src/webhook/create-webhook.ts",
];

/** @type {import('typescript-eslint').Config} */
export default [
  {
    ignores: ["dist/**"],
  },
  ...baseConfig,
  ...restrictEnvAccess,
  {
    files: ["src/**/*.ts"],
    ignores: [...NEXT_SERVER_CODE, "**/env.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [processEnv],
          patterns: [
            {
              group: ["next", "next/*"],
              message:
                "packages/api is framework-free: no new Next imports (see NEXT_SERVER_CODE).",
            },
          ],
        },
      ],
    },
  },
];
