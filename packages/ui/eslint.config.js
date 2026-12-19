import baseConfig from "@agentset/eslint-config/base";
import reactConfig from "@agentset/eslint-config/react";

/** @type {import('typescript-eslint').Config} */
export default [
  {
    ignores: ["dist/**"],
  },
  ...baseConfig,
  ...reactConfig,
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["next", "next/*"],
              message:
                "@agentset/ui stays framework-free: use ./image (Image) instead of next/image and take navigation as props.",
            },
          ],
        },
      ],
    },
  },
];
