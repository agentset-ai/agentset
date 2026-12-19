import { vi } from "vitest";

export type Region = "us" | "eu";

export interface ImportForRegionOptions {
  /**
   * Extra env stubbed before the import. Pass `"harness"` for the full
   * synthetic environment of the integration harness (valid for the region).
   */
  env?: Record<string, string | undefined> | "harness";
}

/**
 * Imports fresh modules as the given deployment region sees them. The single
 * helper behind apps/web/test/helpers/region.ts and
 * packages/engine/test/helpers/region.ts.
 */
export const importForRegion = async <T>(
  region: Region,
  importModules: () => Promise<T>,
  options: ImportForRegionOptions = {},
): Promise<T> => {
  vi.resetModules();
  // the schemas register their ids again when re-imported
  (
    globalThis as { __zod_globalRegistry?: { clear: () => void } }
  ).__zod_globalRegistry?.clear();

  // loaded lazily: unit tests use this helper without the harness services
  const env =
    options.env === "harness"
      ? (await import("./env")).regionTestEnv(region)
      : options.env;
  for (const [key, value] of Object.entries(env ?? {})) {
    vi.stubEnv(key, value);
  }
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);

  return importModules();
};
