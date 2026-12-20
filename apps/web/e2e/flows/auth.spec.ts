/** Magic-link sign-in on the app host. */
import { HOSTS } from "../support/config";
import { expect, settle, test } from "../support/fixtures";
import { magicLink } from "../support/mail";

test("magic link signs an existing member into their org @auth", async ({
  page,
  tenant,
  pageErrors,
}) => {
  await page.goto("/login");
  // hydrated: a submit before that sends the form as a page load
  await settle(page);
  await page.getByLabel("Email").fill(tenant.user.email);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();

  const link = await magicLink(tenant.user.email);
  expect(new URL(link).host).toBe(HOSTS.app);

  await page.goto(link);
  await expect(page).toHaveURL(`/${tenant.organizationSlug}`);
  await expect(
    page.getByRole("link", { name: new RegExp(`Namespace ${tenant.id}`) }),
  ).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("a used magic link does not sign in again @auth", async ({
  page,
  browser,
  tenant,
}) => {
  await page.goto("/login");
  // hydrated: a submit before that sends the form as a page load
  await settle(page);
  await page.getByLabel("Email").fill(tenant.user.email);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();
  const link = await magicLink(tenant.user.email);
  await page.goto(link);
  await expect(page).toHaveURL(`/${tenant.organizationSlug}`);

  const other = await browser.newContext();
  const replay = await other.newPage();
  await replay.goto(link);
  await expect(replay).toHaveURL(/\/login/);
  await other.close();
});
