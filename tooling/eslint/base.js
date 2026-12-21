/// <reference types="./types.d.ts" />

import * as path from "node:path";
import { includeIgnoreFile } from "@eslint/compat";
import eslint from "@eslint/js";
import importPlugin from "eslint-plugin-import";
import turboPlugin from "eslint-plugin-turbo";
import tseslint from "typescript-eslint";

/**
 * All packages that leverage t3-env should use this rule
 */
export const restrictEnvAccess = tseslint.config(
  { ignores: ["**/env.ts", "**/env.client.ts", "**/env.server.ts"] },
  {
    files: ["**/*.js", "**/*.ts", "**/*.tsx"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message:
            "Use `import { env } from '@/env.server'` (or '@/env.client') instead to ensure validated types.",
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          name: "process",
          importNames: ["env"],
          message:
            "Use `import { env } from '@/env.server'` (or '@/env.client') instead to ensure validated types.",
        },
      ],
    },
  },
);

/**
 * Imports no package may use. A config that sets its own
 * `@typescript-eslint/no-restricted-imports` spreads these into its patterns.
 */
export const bannedImportPatterns = [
  {
    // L2-15 replaced tRPC with oRPC
    group: ["@trpc/*"],
    message:
      "tRPC is gone: add an oRPC procedure (packages/api/src/router) and call it through the feature's hooks.",
  },
];

/**
 * Prisma stays inside packages/db (its eslint config keeps only
 * bannedImportPatterns) until L4-10 removes it: enums come from @agentset/db/enums (browser-safe), row
 * and JSON column types from @agentset/db/types (Drizzle-inferred). A config
 * that sets `@typescript-eslint/no-restricted-imports` again replaces these
 * options, so it spreads them back in (apps/web).
 */
export const dbImports = {
  paths: [
    {
      name: "@agentset/db",
      importNames: [
        "ConnectionStatus",
        "ConnectionType",
        "DocumentStatus",
        "IngestJobStatus",
        "NamespaceStatus",
        "OrganizationStatus",
        "Account",
        "Connection",
        "Document",
        "Domain",
        "Hosting",
        "IngestJob",
        "Invitation",
        "Member",
        "Namespace",
        "NamespaceWebhook",
        "Organization",
        "OrganizationApiKey",
        "Session",
        "User",
        "Verification",
        "Webhook",
      ],
      message:
        "Enums come from @agentset/db/enums, row types from @agentset/db/types.",
    },
  ],
  patterns: [
    {
      group: ["@prisma/*"],
      message:
        "Prisma is imported in packages/db only (enums: @agentset/db/enums, types: @agentset/db/types).",
    },
  ],
};

export default tseslint.config(
  // Ignore files not tracked by VCS and any config files
  includeIgnoreFile(path.join(import.meta.dirname, "../../.gitignore")),
  { ignores: ["**/*.config.*"] },
  {
    files: ["**/*.js", "**/*.ts", "**/*.tsx"],
    plugins: {
      import: importPlugin,
      turbo: turboPlugin,
    },
    extends: [
      eslint.configs.recommended,
      ...tseslint.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
    ],
    rules: {
      ...turboPlugin.configs.recommended.rules,
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/consistent-type-imports": [
        "warn",
        { prefer: "type-imports", fixStyle: "separate-type-imports" },
      ],
      "@typescript-eslint/no-misused-promises": [
        2,
        { checksVoidReturn: { attributes: false } },
      ],
      "@typescript-eslint/no-unnecessary-condition": [
        "error",
        {
          allowConstantLoopConditions: true,
        },
      ],
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/restrict-template-expressions": "off",
      "@typescript-eslint/no-unsafe-assignment": "off",
      "import/consistent-type-specifier-style": ["error", "prefer-top-level"],
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: dbImports.paths,
          patterns: [...dbImports.patterns, ...bannedImportPatterns],
        },
      ],
    },
  },
  {
    linterOptions: { reportUnusedDisableDirectives: true },
    languageOptions: { parserOptions: { projectService: true } },
  },
);
