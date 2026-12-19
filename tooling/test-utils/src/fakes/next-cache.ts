import { globalSlot } from "./state";

/**
 * `next/cache` as it behaves in a deployed Next app: a miss returns the fresh
 * value and stores its JSON; a hit returns the parsed JSON (Dates come back as
 * strings).
 */
export const nextCacheFake = globalSlot("nextCache", () => ({
  entries: new Map<string, { body: string | undefined; tags: string[] }>(),
  revalidatedTags: [] as string[],
  hits: 0,
  misses: 0,
  reset() {
    this.entries.clear();
    this.revalidatedTags = [];
    this.hits = 0;
    this.misses = 0;
  },
}));

const unstable_cache =
  <A extends unknown[], R>(
    cb: (...args: A) => Promise<R>,
    keyParts?: string[],
    options: { tags?: string[]; revalidate?: number | false } = {},
  ) =>
  async (...args: A): Promise<R> => {
    const key = `${JSON.stringify(keyParts ?? [])}-${JSON.stringify(args)}`;
    const entry = nextCacheFake.entries.get(key);
    if (entry) {
      nextCacheFake.hits++;
      return (
        entry.body !== undefined ? JSON.parse(entry.body) : undefined
      ) as R;
    }
    nextCacheFake.misses++;
    const result = await cb(...args);
    nextCacheFake.entries.set(key, {
      body: JSON.stringify(result),
      tags: options.tags ?? [],
    });
    return result;
  };

const revalidateTag = (tag: string) => {
  nextCacheFake.revalidatedTags.push(tag);
  for (const [key, entry] of nextCacheFake.entries) {
    if (entry.tags.includes(tag)) nextCacheFake.entries.delete(key);
  }
};

/** `vi.mock("next/cache", nextCacheMock)` */
export const nextCacheMock = async (
  importOriginal: () => Promise<Record<string, unknown>>,
) => ({
  ...(await importOriginal()),
  unstable_cache,
  revalidateTag,
  revalidatePath: () => undefined,
});
