/**
 * Hosting flows: enable in the dashboard and open by path (`/a/<slug>`),
 * chat on a custom domain (Host via --host-resolver-rules / *.localhost),
 * protected hosting sign-in with an emailed code. The custom-domain flows
 * run on Start too; the dashboard waits for Start's dashboard (L3-08).
 */
import type { Page } from "@playwright/test";

import { DEFAULT_CHAT_REPLY } from "../fakes/providers";
import { HOSTS } from "../support/config";
import { target } from "../support/env";
import { expect, settle, test } from "../support/fixtures";
import { loginCode } from "../support/mail";
import { uid } from "../support/world";

test("enable hosting in the dashboard and open it by path @hosting", async ({
  page,
  tenant,
  loginAs,
}) => {
  test.skip(target === "start", "dashboard on Start: L3-08");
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

test("chat on a custom domain answers with the mock model @hosting @start", async ({
  page,
  pageErrors,
}) => {
  await page.goto(`http://${HOSTS.plainDomain}/`);
  await expect(page.getByText("E2E Plain").first()).toBeVisible();
  // hydrated: text typed into the server-rendered page is dropped
  await settle(page);
  await page.getByPlaceholder("Send a message...").fill("Hello from e2e");
  await page.keyboard.press("Enter");
  await expect(page.getByText(DEFAULT_CHAT_REPLY)).toBeVisible({
    timeout: 30_000,
  });
  expect(pageErrors).toEqual([]);
});

test.describe("protected hosting on a custom domain @hosting @start", () => {
  const signIn = async (page: Page, email: string) => {
    await page.goto(`http://${HOSTS.protectedDomain}/`);
    await expect(page).toHaveURL(/\/login/);
    await settle(page);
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
