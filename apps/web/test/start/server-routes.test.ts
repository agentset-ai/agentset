import { getOnlyHandlers, methodNotAllowed } from "@/lib/start/server-routes";
import { describe, expect, it } from "vitest";

describe("getOnlyHandlers", () => {
  const GET = () => new Response("ok");
  const handlers = getOnlyHandlers(GET);

  it("serves GET with the route's handler", () => {
    expect(handlers.GET).toBe(GET);
  });

  it("answers OPTIONS 204 + Allow, as Next does", async () => {
    const res = handlers.OPTIONS();
    expect(res.status).toBe(204);
    expect(res.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
    expect(await res.text()).toBe("");
  });

  it("answers any other method 405 + Allow, no body (M-16)", () => {
    const res = handlers.ANY();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
    expect(res.body).toBeNull();
    expect(handlers).not.toHaveProperty("POST");
  });
});

describe("methodNotAllowed", () => {
  it("carries the given Allow", () => {
    const res = methodNotAllowed("POST, OPTIONS")();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST, OPTIONS");
  });
});
