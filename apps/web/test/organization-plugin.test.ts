import type * as NextServer from "next/server";
import { NextRequest } from "next/server";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "./helpers/env";

const AUTH_SECRET = "better-auth-secret-0123456789abcdefghijkl";
const COOKIE = "__Secure-better-auth.session_token";
const EMAIL = "owner@example.com";
const HOST = "app.agentset.ai";

type Framework = "next" | "start";
type Store = Record<
  | "user"
  | "session"
  | "account"
  | "verification"
  | "organization"
  | "member"
  | "invitation",
  Record<string, unknown>[]
>;

const load = async (framework: Framework) => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", "us");
  vi.stubEnv("BETTER_AUTH_URL", `https://${HOST}`);
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
      NODE_ENV: "test",
      BETTER_AUTH_SECRET: AUTH_SECRET,
      BETTER_AUTH_URL: `https://${HOST}`,
    },
  }));

  const store: Store = {
    user: [],
    session: [],
    account: [],
    verification: [],
    organization: [],
    member: [],
    invitation: [],
  };
  vi.doMock("better-auth/adapters/prisma", () => ({
    prismaAdapter: () => memoryAdapter(store),
  }));
  vi.doMock("@agentset/db/client", () => ({
    db: new Proxy({}, { get: () => ({ findFirst: () => null }) }),
  }));
  vi.doMock("@agentset/api/services/api-key/create", () => ({
    createApiKey: vi.fn(),
  }));
  vi.doMock("next/server", async (importOriginal) => ({
    ...(await importOriginal<typeof NextServer>()),
    after: vi.fn(),
  }));
  const OTPEmail = vi.fn((_: { code: string; email: string }) => null);
  vi.doMock("@agentset/emails", () => ({
    sendEmail: vi.fn(() => Promise.resolve()),
    LoginEmail: () => null,
    OTPEmail,
    InviteUserEmail: () => null,
    WelcomeEmail: () => null,
  }));
  vi.doMock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

  const lib =
    framework === "next"
      ? await import("@/lib/auth")
      : await import("@/lib/start/auth");
  const route =
    framework === "next"
      ? await import("@/app/api/(internal-api)/auth/[...all]/route")
      : { POST: lib.handleAuthRequest };

  const post = (path: string, body: object, cookie?: string) =>
    route.POST(
      new NextRequest(`https://${HOST}/api/auth${path}`, {
        method: "POST",
        headers: {
          host: HOST,
          origin: `https://${HOST}`,
          "content-type": "application/json",
          ...(cookie ? { cookie } : {}),
        },
        body: JSON.stringify(body),
      }),
    );

  await post("/email-otp/send-verification-otp", {
    email: EMAIL,
    type: "sign-in",
  });
  const { code } = OTPEmail.mock.calls.at(-1)![0];
  const signIn = await post("/sign-in/email-otp", { email: EMAIL, otp: code });
  expect(signIn.status).toBe(200);
  const cookie = signIn.headers
    .getSetCookie()
    .map((value) => value.split(";")[0]!)
    .find((value) => value.startsWith(`${COOKIE}=`))!;
  expect(cookie).toBeDefined();

  return { store, post, cookie };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const path of [
    "@/env.client",
    "@/env.server",
    "better-auth/adapters/prisma",
    "@agentset/db/client",
    "@agentset/api/services/api-key/create",
    "@agentset/emails",
    "@vercel/functions",
    "next/server",
  ]) {
    vi.doUnmock(path);
  }
});

describe("organization plugin", () => {
  it.each<Framework>(["next", "start"])(
    "%s: an owner can't delete an organization through the auth routes",
    async (framework) => {
      const { store, post, cookie } = await load(framework);
      const created = await post(
        "/organization/create",
        { name: "Acme", slug: "acme" },
        cookie,
      );
      expect(created.status).toBe(200);
      const { id } = (await created.json()) as { id: string };

      const res = await post(
        "/organization/delete",
        { organizationId: id },
        cookie,
      );
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({
        code: "ORGANIZATION_DELETION_DISABLED",
      });
      expect(store.organization.map((org) => org.id)).toContain(id);
    },
  );
});

describe("reserved organization slugs", () => {
  const RESERVED = {
    code: "ORGANIZATION_SLUG_RESERVED",
    message: "This slug is reserved. Choose another one.",
  };

  it.each<Framework>(["next", "start"])(
    "%s: refuses to create an organization with one, in any case",
    async (framework) => {
      const { store, post, cookie } = await load(framework);
      const before = store.organization.length;

      for (const slug of ["assets", "Login", "api", "_serverFn"]) {
        const res = await post(
          "/organization/create",
          { name: "Reserved", slug },
          cookie,
        );
        expect(res.status, slug).toBe(400);
        expect(await res.json()).toMatchObject(RESERVED);
      }
      expect(store.organization).toHaveLength(before);

      const check = await post(
        "/organization/check-slug",
        { slug: "assets" },
        cookie,
      );
      expect(check.status).toBe(400);
      expect(await check.json()).toMatchObject(RESERVED);

      const free = await post(
        "/organization/check-slug",
        { slug: "acme" },
        cookie,
      );
      expect(await free.json()).toEqual({ status: true });
    },
  );

  it.each<Framework>(["next", "start"])(
    "%s: refuses to rename an organization to one",
    async (framework) => {
      const { store, post, cookie } = await load(framework);
      const created = await post(
        "/organization/create",
        { name: "Acme", slug: "acme" },
        cookie,
      );
      const { id } = (await created.json()) as { id: string };

      const res = await post(
        "/organization/update",
        { organizationId: id, data: { slug: "profile" } },
        cookie,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject(RESERVED);
      expect(store.organization.find((org) => org.id === id)?.slug).toBe(
        "acme",
      );
    },
  );

  it.each<Framework>(["next", "start"])(
    "%s: an organization that has one keeps it; no other takes it",
    async (framework) => {
      const { store, post, cookie } = await load(framework);
      const userId = store.user[0]!.id;
      store.organization.push({
        id: "org_reserved",
        name: "Assets",
        slug: "assets",
        createdAt: new Date(),
      });
      store.member.push({
        id: "mem_reserved",
        organizationId: "org_reserved",
        userId,
        role: "owner",
        createdAt: new Date(),
      });

      // the settings form sends the slug it has along with the name
      const renamed = await post(
        "/organization/update",
        {
          organizationId: "org_reserved",
          data: { name: "Assets Inc", slug: "assets" },
        },
        cookie,
      );
      expect(renamed.status).toBe(200);
      expect(await renamed.json()).toMatchObject({
        name: "Assets Inc",
        slug: "assets",
      });

      const other = await post(
        "/organization/create",
        { name: "Other", slug: "other" },
        cookie,
      );
      const { id } = (await other.json()) as { id: string };
      const taken = await post(
        "/organization/update",
        { organizationId: id, data: { slug: "assets" } },
        cookie,
      );
      expect(taken.status).toBe(400);
      expect(await taken.json()).toMatchObject({
        code: "ORGANIZATION_SLUG_ALREADY_TAKEN",
      });

      // another case of it is not the one it has
      const otherCase = await post(
        "/organization/update",
        { organizationId: id, data: { slug: "ASSETS" } },
        cookie,
      );
      expect(otherCase.status).toBe(400);
      expect(await otherCase.json()).toMatchObject(RESERVED);
    },
  );
});
