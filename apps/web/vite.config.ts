/**
 * TanStack Start build (beside Next until L3-11): `bun run dev:start`,
 * `bun run build:start` (Nitro preset: node-server locally, vercel on Vercel
 * or with NITRO_PRESET=vercel).
 *
 * Loading this config validates the env (src/env.server.ts), like
 * next.config.ts, so a missing or invalid variable fails the build;
 * SKIP_ENV_VALIDATION=1 skips that. VITE_E2E=1 (e2e builds only,
 * e2e/support/env.ts) adds the server function of the e2e CSRF cases.
 */
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { createJiti } from "jiti";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

import {
  posthogRouteRules,
  publicDefines,
  resolveFunctionRegions,
} from "./start-build.ts";

export default defineConfig(async () => {
  const env = process.env;
  // Vercel exposes NEXT_PUBLIC_VERCEL_ENV to Next builds only; the env
  // checks (EU guard included) read it
  if (!env.NEXT_PUBLIC_VERCEL_ENV && env.VERCEL_ENV) {
    env.NEXT_PUBLIC_VERCEL_ENV = env.VERCEL_ENV;
  }

  const jiti = createJiti(import.meta.url);
  await jiti.import("./src/env.server.ts");
  const { EU_VERCEL_REGIONS, isEuRegion, REGION_FEATURES } =
    await jiti.import<typeof import("@agentset/utils")>("@agentset/utils");

  return {
    define: publicDefines(env, { isEu: isEuRegion }),
    envPrefix: ["VITE_", "NEXT_PUBLIC_"],
    resolve: {
      alias: [
        // the navigation adapter's TanStack implementation (P3)
        {
          find: /^@\/lib\/navigation$/,
          replacement: fileURLToPath(
            new URL("./src/lib/navigation/tanstack.tsx", import.meta.url),
          ),
        },
        {
          find: "@",
          replacement: fileURLToPath(new URL("./src", import.meta.url)),
        },
      ],
    },
    // postcss.config.js is Next's Tailwind; Vite uses @tailwindcss/vite
    css: { postcss: { plugins: [] } },
    server: { port: Number(env.PORT ?? 3000) },
    plugins: [
      tailwindcss(),
      tanstackStart({
        importProtection: {
          // env.client.ts holds the public env and is read on both sides
          server: {
            excludeFiles: ["**/node_modules/**", "src/env.client.ts"],
          },
        },
      }),
      nitro({
        // errors outside Start's handling, logged with EU redaction
        errorHandler: fileURLToPath(
          new URL("./src/lib/start/nitro-error.ts", import.meta.url),
        ),
        vercel: {
          // off while Next is the rollback target: with the project's skew
          // protection on (EU), Nitro sets a `__vdpl` cookie on every page
          // load, pinning the browser's API calls to that deployment for
          // the skew window, past an Instant Rollback or a later deploy.
          // Re-enable once Next is deleted, if wanted.
          skewProtection: false,
          // one function for every route (M-4); pinned runtime, else Nitro
          // derives it from the build (`bun --bun` gives bun1.x)
          functions: {
            runtime: "nodejs24.x",
            regions: resolveFunctionRegions(env, {
              isEu: isEuRegion,
              euRegions: EU_VERCEL_REGIONS,
            }),
            maxDuration: 300,
          },
        },
        routeRules: posthogRouteRules(REGION_FEATURES.productAnalytics),
      }),
      viteReact(),
    ],
  };
});
