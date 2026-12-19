import { vi } from "vitest";

type Env = Record<string, string | undefined>;

/** `@/env.server` extends `@/env.client`; a test mocks both with one object. */
export const mockWebEnv = (factory: () => object) => {
  vi.doMock("@/env.client", factory);
  vi.doMock("@/env.server", factory);
};

/**
 * Environment for a child process: `env` plus PATH and HOME, nothing else
 * from this process (no CI, SKIP_ENV_VALIDATION or local config).
 */
export const isolatedEnv = (env: Env): NodeJS.ProcessEnv => {
  const inherited = Object.fromEntries(
    ["PATH", "HOME"].map((name) => [name, process.env[name]]),
  );
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries({ ...inherited, ...env })) {
    if (value !== undefined) result[key] = value;
  }
  return result as NodeJS.ProcessEnv;
};
