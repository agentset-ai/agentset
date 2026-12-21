/**
 * Catch-all server routes of paths only files or Next served: a bare 404
 * no cache keeps, for every method, instead of a page or a hosting lookup.
 */
import { describe, expect, it } from "vitest";

type Handler = (ctx: { request: Request }) => Response | Promise<Response>;

interface CatchAllRoute {
  Route: { options: { server?: { handlers?: unknown } } };
}

const ROUTES: Record<string, () => Promise<CatchAllRoute>> = {
  "/_next/$": () => import("@/routes/[_]next/$"),
  "/icons/$": () => import("@/routes/icons/$"),
  "/_proxy/$": () => import("@/routes/[_]proxy/$"),
};

describe.each(Object.entries(ROUTES))("%s", (path, load) => {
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
      const url = `https://app.agentset.ai${path.replace("$", "static/chunks/a.js")}`;
      const res = await ANY({ request: new Request(url, { method }) });

      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("no-store");
    },
  );
});
