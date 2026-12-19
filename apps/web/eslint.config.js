import baseConfig, { restrictEnvAccess } from "@agentset/eslint-config/base";
import nextjsConfig from "@agentset/eslint-config/nextjs";
import reactConfig from "@agentset/eslint-config/react";

// Repeated here: a later no-restricted-imports entry replaces restrictEnvAccess's
const processEnv = {
  name: "process",
  importNames: ["env"],
  message:
    "Use `import { env } from '@/env.server'` (or '@/env.client') instead to ensure validated types.",
};

const NEXT = ["next", "next/*", "@bprogress/next", "@bprogress/next/*"];
const NEXT_CLIENT = [
  "next/dynamic",
  "next/font",
  "next/font/*",
  "next/form",
  "next/head",
  "next/image",
  "next/link",
  "next/navigation",
  "next/router",
  "next/script",
  "@bprogress/next",
  "@bprogress/next/*",
];
const navigationMessage =
  "next/* is for src/app route files and src/lib/navigation/index.ts only: use @/lib/navigation (Link, useRouter, ...) or a plain element.";

// L2-04 replaced Next's data cache
const nextCache = {
  name: "next/cache",
  message:
    "Use the Redis cache (@agentset/api/cache/redis-cache) or the runtime cache (@agentset/api/cache/runtime-cache).",
};

// Server code that still uses Next server APIs (next/server, next/headers,
// Metadata). It leaves Next with the route handler moves (L2-15, L3-05), the
// in-process host services (L3-01) and the Start head (L3-07); shrink this
// list as it does.
const NEXT_SERVER_CODE = [
  "src/proxy.ts",
  "src/lib/auth.ts",
  "src/lib/metadata.ts",
  "src/lib/api/**",
  "src/lib/middleware/**",
  "src/server/**",
];

/** @type {import('typescript-eslint').Config} */
export default [
  {
    ignores: [".next/**"],
  },
  ...baseConfig,
  ...reactConfig,
  ...nextjsConfig,
  ...restrictEnvAccess,
  {
    files: ["src/app/**/*.ts", "src/app/**/*.tsx"],
    ignores: ["**/env.client.ts", "**/env.server.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [processEnv, nextCache] }],
    },
  },
  {
    files: ["src/**/*.ts", "src/**/*.tsx"],
    ignores: [
      "src/app/**",
      "src/lib/navigation/index.ts",
      "**/env.client.ts",
      "**/env.server.ts",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [processEnv, nextCache],
          patterns: [{ group: NEXT, message: navigationMessage }],
        },
      ],
    },
  },
  {
    files: NEXT_SERVER_CODE,
    ignores: ["**/env.client.ts", "**/env.server.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [processEnv, nextCache],
          patterns: [{ group: NEXT_CLIENT, message: navigationMessage }],
        },
      ],
    },
  },
];
