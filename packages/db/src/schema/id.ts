// Client-side ids for Prisma's `@default(cuid())` columns (no DB default).
// Same shape as Prisma's cuid v1 ("c" + 24 base36 chars: time, counter,
// process block, random) so ids stay uniform until new ids move to cuid2
// (X-15, L4-11). Opaque everywhere: nothing parses or validates the shape
// (only prefixId/normalizeId string prefixes in @agentset/utils).
const BASE = 36;
const BLOCK_SIZE = 4;
const DISCRETE_VALUES = BASE ** BLOCK_SIZE;

const pad = (value: string, size: number) =>
  value.padStart(size, "0").slice(-size);

const randomBlock = () => {
  const [value = 0] = globalThis.crypto.getRandomValues(new Uint32Array(1));
  return pad((value % DISCRETE_VALUES).toString(BASE), BLOCK_SIZE);
};

let counter = 0;
let processBlock: string | undefined;

export const createId = (): string => {
  counter = counter < DISCRETE_VALUES - 1 ? counter + 1 : 0;
  processBlock ??= randomBlock();
  return (
    "c" +
    pad(Date.now().toString(BASE), 8) +
    pad(counter.toString(BASE), BLOCK_SIZE) +
    processBlock +
    randomBlock() +
    randomBlock()
  );
};
