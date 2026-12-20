import baseConfig, { bannedImportPatterns } from "@agentset/eslint-config/base";

/** @type {import('typescript-eslint').Config} */
export default [
  {
    ignores: ["dist/**", "generated/**"],
  },
  ...baseConfig,
  {
    // the one package that imports Prisma (until L4-10)
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: bannedImportPatterns },
      ],
    },
  },
];
