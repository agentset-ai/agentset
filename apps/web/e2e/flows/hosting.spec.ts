/**
 * Hosting flows: enable in the dashboard and open by path (`/a/<slug>`),
 * chat on a custom domain (Host via --host-resolver-rules / *.localhost),
 * protected hosting sign-in with an emailed code. Next only for now: Start
 * serves the dashboard from L3-08 and the hosting chat and auth APIs from
 * L3-05 (its hosting pages: hosts/matrix.spec.ts).
 */
import type { Page } from "@playwright/test";

import { DEFAULT_CHAT_REPLY } from "../fakes/providers";
import { HOSTS } from "../support/config";
import { target } from "../support/env";
import { expect, test } from "../support/fixtures";
import { loginCode } from "../support/mail";
import { uid } from "../support/world";

test.skip(target === "start", "dashboard (L3-08) and APIs (L3-05) on Start");

test("enable hosting in the dashboard and open it by path @hosting", async ({
  page,
  tenant,
  loginAs,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/hosting`,
  );
  await page.getByRole("button", { name: "Enable" }).click();
  await expect(page.getByText("Hosting enabled successfully")).toBeVisible();
  await expect(page.getByText("Your deployment is live!")).toBeVisible();

  const title = `Flow Hosting ${tenant.id}`;
  await page.getByLabel("Title").fill(title);
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText("Hosting settings saved")).toBeVisible();
  // legacy: saving lowercases the generated slug, the form shows the old
  // one until a reload
  await page.reload();
  const slug = await page.getByLabel("Slug").inputValue();
  expect(slug).toMatch(/^[a-z0-9-]+$/);

  await page.goto(`/a/${slug}`);
  await expect(page.getByText(title).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "New Chat" })).toBeVisible();
});

test("chat on a custom domain answers with the mock model @hosting", async ({
  page,
  pageErrors,
}) => {
  await page.goto(`http://${HOSTS.plainDomain}/`);
  await expect(page.getByText("E2E Plain").first()).toBeVisible();
  await page.getByPlaceholder("Send a message...").fill("Hello from e2e");
  await page.keyboard.press("Enter");
  await expect(page.getByText(DEFAULT_CHAT_REPLY)).toBeVisible({
    timeout: 30_000,
  });
  expect(pageErrors).toEqual([]);
});

test.describe("protected hosting on a custom domain @hosting", () => {
  const signIn = async (page: Page, email: string) => {
    await page.goto(`http://${HOSTS.protectedDomain}/`);
    await expect(page).toHaveURL(/\/login/);
    await page.getByLabel("Email").fill(email);
    await page.getByRole("button", { name: "Send login code" }).click();
    await expect(
      page.getByText(`We sent a 6-digit code to ${email}`),
    ).toBeVisible();
    await page.locator("input[data-input-otp]").fill(await loginCode(email));
  };

  test("an allowed email domain gets in", async ({ page }) => {
    const email = `flow-${uid()}@allowed.e2e.test`;
    await signIn(page, email);
    await page.waitForURL((url) => !url.pathname.startsWith("/login"));
    await expect(page.getByRole("button", { name: "New Chat" })).toBeVisible();
    await expect(page.getByText("E2E Secret").first()).toBeVisible();
  });

  test("any other email is not allowed", async ({ page }) => {
    const email = `flow-${uid()}@e2e.test`;
    await signIn(page, email);
    await expect(
      page.getByText("not authorized to access this page"),
    ).toBeVisible();
  });
});
