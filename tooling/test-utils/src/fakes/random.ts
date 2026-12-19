import { vi } from "vitest";

import { globalSlot } from "./state";

const URL_ALPHABET =
  "useandom-26T198340PX75pxJACKVERYMINDBUSHWOLF_GQZbfghjklqvwyzrict";

/** Deterministic `nanoid`: a seeded stream per test/case. */
export const nanoidFake = globalSlot("nanoid", () => ({
  counter: 0,
  reset() {
    this.counter = 0;
  },
}));

const deterministicId = (alphabet: string, size: number) => {
  let n = ++nanoidFake.counter;
  let id = "";
  for (let i = 0; i < size; i++) {
    id += alphabet[(n * 7 + i * 13) % alphabet.length];
    n = Math.floor(n / 3) + i;
  }
  return id;
};

/** `vi.mock("nanoid", nanoidMock)` */
export const nanoidMock = async (
  importOriginal: () => Promise<Record<string, unknown>>,
) => ({
  ...(await importOriginal()),
  nanoid: (size = 21) => deterministicId(URL_ALPHABET, size),
  customAlphabet:
    (alphabet: string, defaultSize = 21) =>
    (size = defaultSize) =>
      deterministicId(alphabet, size),
});

/** mulberry32 */
const seeded = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** Replaces Math.random with a seeded stream until the returned restore runs. */
export const seedMathRandom = (seed = 1) => {
  const spy = vi.spyOn(Math, "random").mockImplementation(seeded(seed));
  return () => spy.mockRestore();
};
