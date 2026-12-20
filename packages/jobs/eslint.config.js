import baseConfig, {
  bannedImportPatterns,
  dbImports,
} from "@agentset/eslint-config/base";

/** @type {import('typescript-eslint').Config} */
export default [
  {
    ignores: [".trigger/**"],
  },
  ...baseConfig,
  {
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            ...dbImports.paths,
            {
              // the web process's pool (attachDatabasePool); a run opens its
              // own (src/db.ts, @agentset/db/trigger)
              name: "@agentset/db/client",
              message:
                "Tasks query through getDrizzle() from src/db.ts; tables and helpers come from @agentset/db/drizzle.",
            },
          ],
          patterns: bannedImportPatterns,
        },
      ],
    },
  },
];
