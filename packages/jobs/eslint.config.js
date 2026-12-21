import baseConfig, {
  bannedImportPatterns,
  dbImports,
} from "@agentset/eslint-config/base";

// Since L4-06 the Trigger.dev bundle has no Prisma (`bun run bundle:check`):
// the tasks query through `getDrizzle()` (src/db.ts). Replaces the base
// config's @agentset/db entry, which bans only some names.
const prismaClient = {
  message:
    "The jobs use Drizzle only: getDrizzle() from src/db.ts, tables and helpers from @agentset/db/drizzle, enums from @agentset/db/enums.",
};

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
            ...dbImports.paths.filter(({ name }) => name !== "@agentset/db"),
            { name: "@agentset/db", ...prismaClient },
            { name: "@agentset/db/client", ...prismaClient },
          ],
          patterns: [...dbImports.patterns, ...bannedImportPatterns],
        },
      ],
    },
  },
];
