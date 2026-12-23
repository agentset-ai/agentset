import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { memoryAdapter } from "better-auth/adapters/memory";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";
import { callRoute } from "./helpers/start-route";

// The package sources are compiled with the classic JSX runtime here
vi.stubGlobal("React", React);

type Region = "us" | "eu";

const EU_HOSTNAMES = {
  NEXT_PUBLIC_APP_HOSTNAME: "eu.agentset.ai",
  NEXT_PUBLIC_API_HOSTNAME: "api.eu.agentset.ai",
};

const loadAuth = async (region: Region, env: Record<string, unknown> = {}) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  vi.stubEnv("BETTER_AUTH_URL", "https://app.agentset.ai");
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: "better-auth-secret-0123456789abcdefghijkl",
      BETTER_AUTH_URL: "https://app.agentset.ai",
      GITHUB_CLIENT_ID: "github-id",
      GITHUB_CLIENT_SECRET: "github-secret",
      ...env,
    },
  }));
  // better-auth's rows live in memory; the app's own queries find nothing
  vi.doMock("@better-auth/drizzle-adapter/relations-v2", () => ({
    drizzleAdapter: () =>
      memoryAdapter(
        Object.fromEntries(
          [
            "user",
            "session",
            "account",
            "verification",
            "organization",
            "member",
            "invitation",
          ].map((model) => [model, []]),
        ),
      ),
  }));
  vi.doMock("@agentset/db/client", () => ({
    drizzleDb: {
      query: new Proxy(
        {},
        { get: () => ({ findFirst: () => Promise.resolve(undefined) }) },
      ),
    },
  }));
  vi.doMock("@agentset/api/services/api-key/create", () => ({
    createApiKey: vi.fn(),
  }));
  // work after the response goes to the platform's waitUntil
  vi.doMock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

  const sendEmail = vi.fn((_: { subject: string; email: string }) =>
    Promise.resolve(),
  );
  const LoginEmail = vi.fn((_: { loginLink: string }) => null);
  vi.doMock("@agentset/emails", () => ({
    sendEmail,
    LoginEmail,
    OTPEmail: () => null,
    InviteUserEmail: () => null,
    WelcomeEmail: () => null,
  }));

  const { makeAuth } = await import("@/lib/auth");

  const post = (baseUrl: string, path: string, body: object) =>
    makeAuth({ baseUrl, isHosting: false }).handler(
      new Request(`${baseUrl}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: baseUrl },
        body: JSON.stringify(body),
      }),
    );

  const requestMagicLink = (baseUrl: string) =>
    post(baseUrl, "/sign-in/magic-link", {
      email: "user@example.com",
      callbackURL: "/",
    });

  const requestOtp = (baseUrl: string) =>
    post(baseUrl, "/email-otp/send-verification-otp", {
      email: "user@example.com",
      type: "sign-in",
    });

  // goes through the auth route, which keys the instance by host
  const requestMagicLinkViaRoute = async (host: string) => {
    const { Route } = await import("@/routes/api/auth/$");
    return callRoute(
      Route,
      new Request(`https://${host}/api/auth/sign-in/magic-link`, {
        method: "POST",
        headers: {
          host,
          origin: `https://${host}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ email: "user@example.com", callbackURL: "/" }),
      }),
    );
  };

  return {
    requestMagicLink,
    requestMagicLinkViaRoute,
    requestOtp,
    sendEmail,
    LoginEmail,
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const path of [
    "@/env.client",
    "@/env.server",
    "@better-auth/drizzle-adapter/relations-v2",
    "@agentset/db/client",
    "@agentset/api/services/api-key/create",
    "@agentset/emails",
    "@/lib/auth-client",
    "@/lib/navigation",
    "@vercel/functions",
    "usehooks-ts",
  ]) {
    vi.doUnmock(path);
  }
});

describe("magic link sign-in", () => {
  it.each<[Region, string, Record<string, unknown>]>([
    ["us", "https://app.agentset.ai", {}],
    ["us", "https://staging.agentset.ai", {}],
    ["eu", "https://eu.agentset.ai", EU_HOSTNAMES],
    [
      "eu",
      "https://app-agentset-ai-eu-git-x-agentset.vercel.app",
      EU_HOSTNAMES,
    ],
  ])("is sent on %s from the app host %s", async (region, baseUrl, env) => {
    const { requestMagicLink, sendEmail, LoginEmail } = await loadAuth(
      region,
      env,
    );

    const res = await requestMagicLink(baseUrl);

    expect(res.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const { loginLink } = LoginEmail.mock.calls[0]![0];
    expect(new URL(loginLink).origin).toBe(baseUrl);
  });

  it("is sent on localhost in development", async () => {
    const { requestMagicLink, sendEmail } = await loadAuth("us", {
      NEXT_PUBLIC_VERCEL_ENV: "development",
    });

    const res = await requestMagicLink("http://localhost:3000");

    expect(res.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it.each<[Region, string, Record<string, unknown>]>([
    ["us", "https://docs.example.com", {}],
    ["eu", "https://docs.example.com", EU_HOSTNAMES],
    ["us", "https://api.agentset.ai", {}],
    ["eu", "https://api.eu.agentset.ai", EU_HOSTNAMES],
  ])("is refused on %s from %s", async (region, baseUrl, env) => {
    const { requestMagicLink, sendEmail } = await loadAuth(region, env);

    const res = await requestMagicLink(baseUrl);

    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      message: expect.stringContaining("login code") as string,
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it.each<[string, number, number]>([
    ["docs.example.com", 403, 0],
    ["app.agentset.ai", 200, 1],
  ])(
    "follows the request host in the auth route (%s)",
    async (host, status, sent) => {
      const { requestMagicLinkViaRoute, sendEmail } = await loadAuth("us");

      const res = await requestMagicLinkViaRoute(host);

      expect(res.status).toBe(status);
      expect(sendEmail).toHaveBeenCalledTimes(sent);
    },
  );
});

describe("email code sign-in", () => {
  it.each<[Region, string, Record<string, unknown>]>([
    ["us", "https://docs.example.com", {}],
    ["eu", "https://docs.example.com", EU_HOSTNAMES],
    ["us", "https://app.agentset.ai", {}],
  ])("is sent on %s from %s", async (region, baseUrl, env) => {
    const { requestOtp, sendEmail } = await loadAuth(region, env);

    const res = await requestOtp(baseUrl);

    expect(res.status).toBe(200);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]![0].subject).toBe(
      "Your Agentset login code",
    );
  });
});

describe("hosted login form", () => {
  it.each<Region>(["us", "eu"])(
    "offers an email code only on %s",
    async (region) => {
      vi.resetModules();
      vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
      vi.doMock("@/lib/navigation", () => ({
        useSearchParams: () => new URLSearchParams(),
      }));
      vi.doMock("@/lib/auth-client", () => ({
        authClient: { signIn: {}, emailOtp: {} },
      }));
      vi.doMock("usehooks-ts", () => ({ useIsClient: () => false }));

      const { LoginForm } =
        await import("@/features/hosting-site/components/login-form");
      const html = renderToStaticMarkup(
        React.createElement(
          QueryClientProvider,
          { client: new QueryClient() },
          React.createElement(LoginForm),
        ),
      );

      expect(html).toContain("Send login code");
      expect(html.toLowerCase()).not.toContain("magic link");
    },
  );
});
