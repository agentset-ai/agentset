import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "../helpers/env";

const setCookie = vi.hoisted(() => vi.fn());
const loadSessionForHost = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start/server", () => ({
  getRequestHeaders: vi.fn(),
  setCookie,
}));
vi.mock("@/lib/start/auth", () => ({ loadSessionForHost }));
vi.mock("@agentset/api/hosting/default-org", () => ({
  getDefaultOrganizationSlug: vi.fn(),
}));

const load = async () => {
  vi.resetModules();
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
    },
  }));
  return import("@/lib/start/app-entry.server");
};

let mod: Awaited<ReturnType<typeof load>>;

beforeEach(async () => {
  mod = await load();
});

afterEach(() => {
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
  vi.clearAllMocks();
});

const APP = "app.agentset.ai";

/** A page load on the app host without a session cookie. */
const visit = (path: string) =>
  mod.appEntryResponse(
    new Request(`https://${APP}${path}`, { headers: { host: APP } }),
  );

describe("app host entry rules on Start", () => {
  it.each([
    "/api",
    "/api/",
    "/API",
    "/Api/x",
    "/%61pi",
    "//api/x",
    "/api/v1/x",
  ])("leave the API path %s to its routes", async (path) => {
    expect(mod.appEntryApplies(path)).toBe(false);
    expect(await visit(path)).toBeUndefined();
  });

  it.each(["/", "/acme", "/apiary", "/acme/api"])(
    "send a visitor without a session from %s to /login",
    async (path) => {
      expect(mod.appEntryApplies(path)).toBe(true);
      const res = await visit(path);
      expect(res?.status).toBe(307);
      expect(res?.headers.get("location")).toBe("/login");
    },
  );

  it.each(["/_next/static/chunks/a.js", "/icons/x", "/_proxy/x"])(
    "leave the file path %s to its routes",
    async (path) => {
      expect(mod.appEntryApplies(path)).toBe(false);
      expect(await visit(path)).toBeUndefined();
    },
  );

  it.each(["/a/acme", "/_hosting/s.acme"])("leave %s alone", (path) => {
    expect(mod.appEntryApplies(path)).toBe(false);
  });
});
