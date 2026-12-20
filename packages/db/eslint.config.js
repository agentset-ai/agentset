import baseConfig from "@agentset/eslint-config/base";

/** @type {import('typescript-eslint').Config} */
export default [
  {
    ignores: ["dist/**", "generated/**"],
  },
  ...baseConfig,
  {
    // tsconfig.json leaves it to tsconfig.prisma.json (see there)
    files: ["src/trigger.ts"],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: "./tsconfig.prisma.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
];
