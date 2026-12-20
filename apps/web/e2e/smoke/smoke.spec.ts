/** Smoke: email-code login (new user → auto org) and the dashboard. */
import { expect, settle, test } from "../support/fixtures";
import { loginCode } from "../support/mail";
import { uid, WORLD } from "../support/world";

test("login with an email code lands on the new org dashboard @smoke @auth", async ({
  page,
}) => {
  const email = `otp-${uid()}@e2e.test`;
  await page.goto("/login");
  // hydrated: a submit before that sends the form as a page load
  await settle(page);
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Use a login code instead" }).click();
  await expect(
    page.getByText(`We sent a 6-digit code to ${email}`),
  ).toBeVisible();

  await page.locator("input[data-input-otp]").fill(await loginCode(email));

  // verify → "/" → 307 to the org created for the new user
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), {
    timeout: 30_000,
  });
  expect(new URL(page.url()).pathname).toMatch(/^\/[\w-]+$/);
  expect(new URL(page.url()).pathname).not.toBe("/create-organization");
  await expect(
    page.getByRole("button", { name: "New Namespace" }).first(),
  ).toBeVisible();
});

test("dashboard lists the org's namespaces @smoke", async ({
  page,
  loginAs,
  pageErrors,
}) => {
  await loginAs(WORLD.owner.id, { activeOrganizationId: WORLD.org.id });
  await page.goto("/");
  await expect(page).toHaveURL(`/${WORLD.org.slug}`);
  await expect(
    page.getByRole("link", { name: /^Docs .*documents/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /^Secret .*documents/ }),
  ).toBeVisible();
  expect(pageErrors).toEqual([]);
});
