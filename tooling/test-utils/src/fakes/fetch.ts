import { globalSlot } from "./state";

export interface FetchHandler {
  /** Matches on the request URL host (exact). */
  host: string;
  handle: (request: Request) => Promise<Response> | Response;
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Wraps global fetch: registered hosts are served by fakes, loopback goes to
 * the local services (SRH), anything else fails and is recorded, so a test
 * can never reach the internet.
 */
export const fetchFake = globalSlot("fetch", () => ({
  handlers: new Map<string, FetchHandler["handle"]>(),
  unexpected: [] as string[],
  original: undefined as typeof fetch | undefined,
  reset() {
    this.unexpected = [];
  },
  register(handler: FetchHandler) {
    this.handlers.set(handler.host, handler.handle);
  },
}));

export const installFetchFake = (handlers: FetchHandler[] = []) => {
  for (const handler of handlers) fetchFake.register(handler);
  if (fetchFake.original) return;
  const original = globalThis.fetch;
  fetchFake.original = original;
  globalThis.fetch = async (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const handler = fetchFake.handlers.get(url.host);
    if (handler) return handler(request);
    if (LOOPBACK.has(url.hostname)) return original(input, init);
    fetchFake.unexpected.push(`${request.method} ${url.origin}${url.pathname}`);
    throw new TypeError(`fetch failed: unexpected network call to ${url.host}`);
  };
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
