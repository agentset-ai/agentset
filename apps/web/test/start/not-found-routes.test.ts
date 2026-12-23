/**
 * Catch-all server routes of paths only files or Next served: a bare 404
 * no cache keeps, for every method, instead of a page or a hosting lookup.
 */
import { describe, expect, it } from "vitest";

type Handler = (ctx: { request: Request }) => Response | Promise<Response>;

interface CatchAllRoute {
  Route: { options: { server?: { handlers?: unknown } } };
}

/** Each route with a path it serves. */
const ROUTES: [string, string, () => Promise<CatchAllRoute>][] = [
  ["/_next/$", "/_next/static/chunks/a.js", () => import("@/routes/[_]next/$")],
  ["/icons/$name/$", "/icons/a/b.svg", () => import("@/routes/icons/$name/$")],
  ["/_proxy/$", "/_proxy/a/b", () => import("@/routes/[_]proxy/$")],
];

describe.each(ROUTES)("%s", (_route, path, load) => {
  const handlers = async () => {
    const { Route } = await load();
    return Route.options.server?.handlers as { ANY: Handler };
  };

  it("answers every method with the same handler", async () => {
    expect(Object.keys(await handlers())).toEqual(["ANY"]);
  });

  it.each(["GET", "HEAD", "POST", "OPTIONS"])(
    "%s: 404, no-store",
    async (method) => {
      const { ANY } = await handlers();
      const url = `https://app.agentset.ai${path}`;
      const res = await ANY({ request: new Request(url, { method }) });

      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    },
  );
});
