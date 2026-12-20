import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

const SESSION = {
  user: { id: "user_1", email: "member@example.com" },
  session: { id: "session_1" },
};

// The dashboard's RPC route on a US production deployment: app hosts
// app.agentset.ai, staging.agentset.ai and localhost:3000
const loadRoute = async () => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", "us");
  vi.stubEnv("PORT", undefined);
  // the app router loads the packages' server env
  vi.stubEnv("SKIP_ENV_VALIDATION", "1");
  // the Stripe client is made on import (organization deletion)
  vi.stubEnv("STRIPE_API_KEY", "sk_test_rpc_route");
  // and the Resend client (webhook creation emails the owner)
  vi.stubEnv("RESEND_API_KEY", "re_test_rpc_route");
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
    },
  }));
  vi.doMock("@agentset/db/client", () => ({ db: {} }));
  const getAppSession = vi.fn((_headers: Headers) =>
    Promise.resolve<typeof SESSION | null>(null),
  );
  vi.doMock("@/lib/auth", () => ({ getAppSession }));

  const route = await import("@/app/api/(internal-api)/rpc/[[...rest]]/route");
  return { route, getAppSession };
};

type Route = Awaited<ReturnType<typeof loadRoute>>["route"];

const rpc = (
  handler: Route["POST"],
  {
    host = "app.agentset.ai",
    method = "POST",
    path = "public/namespaces/list",
    headers = { "sec-fetch-site": "same-origin" },
  }: {
    host?: string;
    method?: string;
    path?: string;
    headers?: Record<string, string>;
  } = {},
) =>
  handler(
    new Request(`https://${host}/api/rpc/${path}`, {
      method,
      headers: { host, "content-type": "application/json", ...headers },
      body: method === "POST" ? JSON.stringify({ json: {} }) : undefined,
    }),
  );

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
  vi.doUnmock("@agentset/db/client");
  vi.doUnmock("@/lib/auth");
});

// each test imports the whole app router afresh: slow on a busy machine
describe("/api/rpc route", { timeout: 20_000 }, () => {
  it("serves every method through the handler", async () => {
    const { route } = await loadRoute();
    const methods = [
      "GET",
      "HEAD",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
    ];

    for (const method of methods) {
      expect(route[method as keyof Route]).toBe(route.POST);
    }
    for (const method of methods.filter((m) => m !== "POST")) {
      const res = await rpc(route.POST, { method });
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
  });

  it.each([
    "app.agentset.ai",
    "APP.agentset.ai",
    "www.app.agentset.ai",
    "staging.agentset.ai",
    "localhost:3000",
    "agentset-git-branch.vercel.app",
  ])("answers on the app host %s with the app session", async (host) => {
    const { route, getAppSession } = await loadRoute();
    const res = await rpc(route.POST, { host });

    expect(res.status).toBe(401);
    expect(getAppSession).toHaveBeenCalledOnce();
    expect(getAppSession.mock.calls[0]![0].get("host")).toBe(host);
  });

  it.each([
    "api.agentset.ai",
    "docs.example.com",
    "agentset.ai",
    "localhost:3001",
  ])("answers a JSON 404 on %s, before any session lookup", async (host) => {
    const { route, getAppSession } = await loadRoute();
    const res = await rpc(route.POST, { host });

    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(getAppSession).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>]>([
    ["cross-site fetch", { "sec-fetch-site": "cross-site" }],
    ["another origin", { origin: "https://evil.example" }],
    ["no origin at all", {}],
  ])("rejects a %s with 403", async (_name, headers) => {
    const { route, getAppSession } = await loadRoute();
    const res = await rpc(route.POST, { headers });

    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(getAppSession).not.toHaveBeenCalled();
  });

  it("asks a signed-in caller for the organization", async () => {
    const { route, getAppSession } = await loadRoute();
    getAppSession.mockResolvedValue(SESSION);
    const res = await rpc(route.POST);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      json: { code: "bad_request", message: "Missing organization" },
    });
  });

  it("answers a JSON 404 for an unknown procedure", async () => {
    const { route } = await loadRoute();
    const res = await rpc(route.POST, { path: "public/nope" });

    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
  });
});
