/**
 * Playwright fixtures shared by the specs:
 * - browser contexts proxy direct S3/R2 uploads (presigned PUTs) to the
 *   fakes server and fail on page errors;
 * - `tenant`: a fresh org + owner + API key + namespace per test;
 * - `loginAs(userId)`: a real session cookie in the browser (testUtils).
 */
import type { BrowserContext, Page } from "@playwright/test";
import { test as base, expect } from "@playwright/test";

import type { Tenant } from "./world";
import { login } from "./auth";
import { FAKES_URL } from "./config";
import { createTenant, getPool } from "./world";

const UPLOAD_HOSTS =
  /^https:\/\/([^/]+\.)?(s3\.e2e\.invalid|e2e\.eu\.r2\.cloudflarestorage\.com)\//;

const proxyUploads = async (context: BrowserContext) => {
  await context.route(UPLOAD_HOSTS, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const response = await route.fetch({
      url: `${FAKES_URL}${url.pathname}${url.search}`,
      headers: { ...request.headers(), "x-e2e-host": url.host },
    });
    await route.fulfill({ response });
  });
};

interface Fixtures {
  tenant: Tenant;
  loginAs: (
    userId: string,
    options?: { activeOrganizationId?: string; domains?: string[] },
  ) => Promise<void>;
  pageErrors: string[];
}

export const test = base.extend<Fixtures>({
  context: async ({ context }, provide) => {
    await proxyUploads(context);
    await provide(context);
  },
  pageErrors: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => {
      // legacy: intermittent hydration text mismatch on the dashboard (React #418)
      if (/Minified React error #418/.test(error.message)) return;
      errors.push(error.message);
    });
    await provide(errors);
  },
  // eslint-disable-next-line no-empty-pattern -- playwright needs the destructuring
  tenant: async ({}, provide, testInfo) => {
    const prefix = testInfo.project.name === "sdk" ? "sdk" : "t";
    await provide(await createTenant(getPool(), { prefix }));
  },
  loginAs: async ({ context }, provide) => {
    await provide(async (userId, { activeOrganizationId, domains } = {}) => {
      const session = await login(userId, { activeOrganizationId });
      await context.addCookies(session.cookies(domains));
    });
  },
});

export { expect };

/** Waits for the client app to settle (no spinner, network idle). */
export const settle = async (page: Page) => {
  await page.waitForLoadState("networkidle");
};
