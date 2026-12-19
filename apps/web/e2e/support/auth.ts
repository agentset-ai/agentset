/**
 * Test-only better-auth instance with the `testUtils` plugin: mints real
 * sessions in the e2e database, signed with the app server's secret, so a
 * test can start logged in. Same cookie config as the app
 * (`useSecureCookies`, src/lib/auth.ts). Never imported by app code, and it
 * refuses to run outside an e2e run (E2E=1, no Vercel env, loopback DB).
 */
import type { Cookie } from "@playwright/test";
import { betterAuth } from "better-auth";
import { organization, testUtils } from "better-auth/plugins";

import { APP_URL, SESSION_COOKIE } from "./config";
import { assertE2EEnvironment, BETTER_AUTH_SECRET } from "./env";
import { getPool } from "./world";

let instance: ReturnType<typeof createTestAuth> | undefined;

const createTestAuth = () => {
  assertE2EEnvironment("better-auth testUtils");
  return betterAuth({
    baseURL: APP_URL,
    secret: BETTER_AUTH_SECRET,
    database: getPool(),
    advanced: { useSecureCookies: true },
    session: { expiresIn: 60 * 60 * 24 },
    plugins: [organization(), testUtils()],
  });
};

const helpers = async () => {
  instance ??= createTestAuth();
  return (await instance.$context).test;
};

/** Session for a user; `activeOrganizationId` as the app's login hook sets it. */
export const login = async (
  userId: string,
  { activeOrganizationId }: { activeOrganizationId?: string } = {},
) => {
  const test = await helpers();
  const result = await test.login({
    userId,
    session: activeOrganizationId ? { activeOrganizationId } : undefined,
  });
  const cookie = result.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!cookie) throw new Error(`testUtils returned no ${SESSION_COOKIE}`);
  return {
    token: result.token,
    /** `Cookie` request header value */
    header: `${cookie.name}=${cookie.value}`,
    /** Playwright cookies for the given hosts (default: the app host) */
    cookies: (domains: string[] = ["localhost"]): Cookie[] =>
      domains.map((domain) => ({
        name: cookie.name,
        value: cookie.value,
        domain,
        path: "/",
        expires: Math.floor(Date.now() / 1000) + 60 * 60,
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      })),
  };
};
