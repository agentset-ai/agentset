/**
 * Fake state lives on globalThis: code under test is re-imported per region
 * (vi.resetModules), the fakes must stay one instance per worker.
 */
const KEY = Symbol.for("agentset.test-utils.fakes");

export const globalSlot = <T>(name: string, create: () => T): T => {
  const store = ((globalThis as Record<symbol, unknown>)[KEY] ??= {}) as Record<
    string,
    unknown
  >;
  return (store[name] ??= create()) as T;
};

/** Deterministic counter-based ids (`run_1`, `email_2`, ...). */
export const createCounter = () => {
  const counters = new Map<string, number>();
  return {
    next(prefix: string) {
      const n = (counters.get(prefix) ?? 0) + 1;
      counters.set(prefix, n);
      return `${prefix}${n}`;
    },
    reset() {
      counters.clear();
    },
  };
};
