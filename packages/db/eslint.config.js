import baseConfig, { bannedImportPatterns } from "@agentset/eslint-config/base";

/** @type {import('typescript-eslint').Config} */
export default [
  {
    ignores: ["dist/**"],
  },
  ...baseConfig,
  {
    // the base config's @agentset/db rule is for its importers
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: bannedImportPatterns },
      ],
    },
  },
];
