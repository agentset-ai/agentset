import { fileURLToPath } from "node:url";

/**
 * Local test services for one slot (see scripts/wt-env.sh). Defaults match
 * slot "a"; CI sets the same variables for its service containers.
 */
export interface HarnessConfig {
  slot: string;
  pgHost: string;
  pgPort: number;
  pgUser: string;
  pgPassword: string;
  srhUrl: string;
  templateDb: string;
}

const SLOT_OFFSETS: Record<string, number> = { a: 0, b: 100, c: 200 };

export const getHarnessConfig = (
  env: Record<string, string | undefined> = process.env,
): HarnessConfig => {
  const slot = env.AGENTSET_TEST_SLOT ?? "a";
  const offset = SLOT_OFFSETS[slot];
  if (offset === undefined) {
    throw new Error(
      `Unknown AGENTSET_TEST_SLOT "${slot}" (expected a, b or c)`,
    );
  }

  const srhPort = Number(env.SRH_PORT ?? 57180 + offset);

  return {
    slot,
    pgHost: env.PG_HOST ?? "127.0.0.1",
    pgPort: Number(env.PG_PORT ?? 55132 + offset),
    pgUser: env.PG_USER ?? "agentset",
    pgPassword: env.PG_PASSWORD ?? "agentset",
    srhUrl: env.SRH_URL ?? `http://127.0.0.1:${srhPort}`,
    templateDb: env.TEST_TEMPLATE_DB ?? `agentset_template_${slot}`,
  };
};

/** Vitest worker number (1-based), stable for the lifetime of a worker. */
export const getWorkerId = () =>
  // eslint-disable-next-line turbo/no-undeclared-env-vars -- set by vitest
  Number(process.env.VITEST_POOL_ID ?? process.env.VITEST_WORKER_ID ?? "1");

export const MAX_WORKERS = 32;

export const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
