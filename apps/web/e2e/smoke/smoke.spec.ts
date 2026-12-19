/** Smoke: email-code login (new user → auto org) and the dashboard. */
import { eventually, fakes } from "../fakes/client";
import { expect, test } from "../support/fixtures";
import { uid, WORLD } from "../support/world";

const otpFrom = (text: string) => {
  const code = /\b(\d{6})\b/.exec(text)?.[1];
  if (!code) throw new Error("no 6-digit code in the email");
  return code;
};

test("login with an email code lands on the new org dashboard @smoke @auth", async ({
  page,
}) => {
  const email = `otp-${uid()}@e2e.test`;
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("heading", { name: "Check your email" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Use a login code instead" }).click();
  await expect(
    page.getByText(`We sent a 6-digit code to ${email}`),
  ).toBeVisible();

  const [mail] = await eventually(async () =>
    (await fakes.emails(email)).filter((m) => /login code/i.test(m.subject)),
  );
  expect(mail, "login code email").toBeDefined();
  await page
    .locator("input[data-input-otp]")
    .fill(otpFrom(mail!.text || mail!.html));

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
  await expect(page.getByRole("link", { name: /Docs/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Secret/ })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
