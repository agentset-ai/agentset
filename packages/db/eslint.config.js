import baseConfig from "@agentset/eslint-config/base";

/** @type {import('typescript-eslint').Config} */
export default [
  {
    // generated/: removed Prisma client output, still in old clones
    ignores: ["dist/**", "generated/**"],
  },
  ...baseConfig,
];
