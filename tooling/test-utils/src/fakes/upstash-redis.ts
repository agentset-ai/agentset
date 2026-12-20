/**
 * In-memory stand-in for the parts of the Upstash Redis client the API cache
 * uses (get, set EX/NX, sadd, smembers, expire, del, pipeline, multi), with
 * Upstash's JSON round trip: objects are stored as JSON and parsed on read,
 * so Dates come back as strings. Time comes from `now()` (seconds) so TTLs
 * can be tested without waiting. Integration tests use the real client
 * against serverless-redis-http instead.
 */

type Entry = { value: string | string[]; expiresAt?: number };

export interface FakeRedisOptions {
  /** Seconds; defaults to the wall clock. */
  now?: () => number;
}

export const createFakeRedis = ({
  now = () => Date.now() / 1000,
}: FakeRedisOptions = {}) => {
  const store = new Map<string, Entry>();
  const commands: string[][] = [];
  let failure: Error | null = null;

  const live = (key: string) => {
    const entry = store.get(key);
    if (entry?.expiresAt !== undefined && entry.expiresAt <= now()) {
      store.delete(key);
      return undefined;
    }
    return entry;
  };

  const serialize = (value: unknown) =>
    typeof value === "string" ? value : JSON.stringify(value);

  const deserialize = (value: string) => {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      return value;
    }
  };

  const run = (command: string, args: unknown[]) => {
    commands.push([command, ...args.map(String)]);
    if (failure) throw failure;
    const [key] = args as [string];
    switch (command) {
      case "get": {
        const entry = live(key);
        if (entry === undefined) return null;
        if (Array.isArray(entry.value)) throw new Error("WRONGTYPE");
        return deserialize(entry.value);
      }
      case "set": {
        const [, value, options] = args as [
          string,
          unknown,
          { ex?: number; nx?: boolean } | undefined,
        ];
        if (options?.nx && live(key) !== undefined) return null;
        store.set(key, {
          value: serialize(value),
          expiresAt: options?.ex === undefined ? undefined : now() + options.ex,
        });
        return "OK";
      }
      case "sadd": {
        const [, member] = args as [string, string];
        const entry = live(key);
        const members = Array.isArray(entry?.value) ? entry.value : [];
        if (members.includes(member)) return 0;
        store.set(key, {
          value: [...members, member],
          expiresAt: entry?.expiresAt,
        });
        return 1;
      }
      case "smembers": {
        const entry = live(key);
        return Array.isArray(entry?.value) ? [...entry.value] : [];
      }
      case "expire": {
        const [, seconds] = args as [string, number];
        const entry = live(key);
        if (!entry) return 0;
        entry.expiresAt = now() + seconds;
        return 1;
      }
      case "del": {
        let count = 0;
        for (const k of args as string[]) {
          if (live(k) !== undefined) count++;
          store.delete(k);
        }
        return count;
      }
      default:
        throw new Error(`fake redis: unsupported command ${command}`);
    }
  };

  const batch = () => {
    const queued: [string, unknown[]][] = [];
    const queue = (command: string, args: unknown[]) => {
      queued.push([command, args]);
      return commands;
    };
    const commands = {
      set: (key: string, value: unknown, options?: object) =>
        queue("set", [key, value, options]),
      sadd: (key: string, member: string) => queue("sadd", [key, member]),
      smembers: (key: string) => queue("smembers", [key]),
      expire: (key: string, seconds: number) => queue("expire", [key, seconds]),
      del: (...keys: string[]) => queue("del", keys),
      // all or nothing, like a failed MULTI/EXEC or HTTP pipeline
      exec: () =>
        Promise.resolve().then(() => {
          if (failure) throw failure;
          return queued.map(([c, a]) => run(c, a));
        }),
    };
    return commands;
  };

  return {
    get: (key: string) => Promise.resolve().then(() => run("get", [key])),
    multi: batch,
    pipeline: batch,

    /** Every command run, as [name, ...args]. */
    commands,
    /** The raw stored string, or the members of a set. */
    raw: (key: string) => live(key)?.value ?? null,
    ttl: (key: string) => {
      const expiresAt = live(key)?.expiresAt;
      return expiresAt === undefined ? null : expiresAt - now();
    },
    keys: () => [...store.keys()].filter((key) => live(key) !== undefined),
    /** Makes every later command fail (null restores). */
    failWith: (error: Error | null) => {
      failure = error;
    },
  };
};

export type FakeRedis = ReturnType<typeof createFakeRedis>;
