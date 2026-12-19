/**
 * Build-time inputs of the TanStack Start build (vite.config.ts), as pure
 * functions of the build environment. Every variable read here is listed in
 * the `build:start` task `env` of apps/web/turbo.json.
 */

type Env = Record<string, string | undefined>;

/** The region a project's functions run in when FUNCTION_REGIONS is unset. */
export const DEFAULT_FUNCTION_REGIONS = {
  us: ["iad1"],
  eu: ["fra1"],
} as const;

const REGION_ID = /^[a-z]{3}\d$/;

/**
 * Vercel function regions: FUNCTION_REGIONS (comma-separated) or the
 * region's default. The EU build only runs in the EU regions, the US build
 * never does.
 */
export const resolveFunctionRegions = (
  env: Env,
  { isEu, euRegions }: { isEu: boolean; euRegions: readonly string[] },
): string[] => {
  const configured = (env.FUNCTION_REGIONS ?? "")
    .split(",")
    .map((region) => region.trim())
    .filter(Boolean);
  const regions =
    configured.length > 0
      ? configured
      : [...DEFAULT_FUNCTION_REGIONS[isEu ? "eu" : "us"]];

  const invalid = regions.filter((region) => !REGION_ID.test(region));
  if (invalid.length > 0) {
    throw new Error(
      `FUNCTION_REGIONS: not a Vercel region id: ${invalid.join(", ")}`,
    );
  }

  const outside = regions.filter(
    (region) => euRegions.includes(region) !== isEu,
  );
  if (outside.length > 0) {
    throw new Error(
      isEu
        ? `FUNCTION_REGIONS: the EU build runs only in ${euRegions.join(", ")} (got ${outside.join(", ")})`
        : `FUNCTION_REGIONS: the US build may not run in the EU regions (got ${outside.join(", ")})`,
    );
  }
  return regions;
};

/** Hostname of ASSETS_S3_URL, when it parses (env validation reports the rest). */
export const assetsHostname = (assetsUrl: string | undefined) =>
  assetsUrl && URL.canParse(assetsUrl)
    ? new URL(assetsUrl).hostname
    : undefined;

/**
 * `define` entries that inline `process.env.NEXT_PUBLIC_*` at build time,
 * client and server, as Next does (workspace packages read them at module
 * scope):
 * - every NEXT_PUBLIC_* variable of the build environment;
 * - NEXT_PUBLIC_VERCEL_ENV from VERCEL_ENV (Vercel exposes the prefixed
 *   variable to Next builds only);
 * - on EU, NEXT_PUBLIC_ASSETS_HOSTNAME from ASSETS_S3_URL (next.config.ts).
 */
export const publicDefines = (
  env: Env,
  { isEu }: { isEu: boolean },
): Record<string, string> => {
  const values: Env = Object.fromEntries(
    Object.entries(env).filter(([key]) => key.startsWith("NEXT_PUBLIC_")),
  );
  values.NEXT_PUBLIC_VERCEL_ENV = env.NEXT_PUBLIC_VERCEL_ENV ?? env.VERCEL_ENV;
  if (isEu) {
    const hostname = assetsHostname(env.ASSETS_S3_URL);
    if (hostname) values.NEXT_PUBLIC_ASSETS_HOSTNAME = hostname;
  }

  return Object.fromEntries(
    Object.entries(values)
      .filter((entry): entry is [string, string] => entry[1] !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => [`process.env.${key}`, JSON.stringify(value)]),
  );
};

/**
 * PostHog proxy (next.config.ts rewrites), US only. On the Vercel preset
 * these become CDN rewrites ahead of the function, `static/**` first.
 */
export const posthogRouteRules = (
  productAnalytics: boolean,
): Record<string, { proxy: string }> =>
  productAnalytics
    ? {
        "/_proxy/posthog/ingest/static/**": {
          proxy: "https://us-assets.i.posthog.com/static/**",
        },
        "/_proxy/posthog/ingest/**": {
          proxy: "https://us.i.posthog.com/**",
        },
      }
    : {};
