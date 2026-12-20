/**
 * Hosting flows: enable in the dashboard and open by path (`/a/<slug>`),
 * add, check and remove a custom domain, admin-only changes; chat on a
 * custom domain (Host via --host-resolver-rules / *.localhost), protected
 * hosting sign-in with an emailed code. The custom-domain flows run on
 * Start too; the namespace hosting page waits for Start's namespace pages
 * (L3-09).
 */
import type { Page } from "@playwright/test";

import { DEFAULT_CHAT_REPLY } from "../fakes/providers";
import { HOSTS } from "../support/config";
import { target } from "../support/env";
import { expect, settle, test } from "../support/fixtures";
import { loginCode } from "../support/mail";
import {
  addMember,
  createHosting,
  createNamespace,
  createUser,
  getPool,
  uid,
} from "../support/world";

/** What a member gets on an admin-only hosting or domain change (S4). */
const MEMBER_REFUSED =
  "You don't have permission to do this in this organization.";

test("enable hosting in the dashboard and open it by path @hosting", async ({
  page,
  tenant,
  loginAs,
}) => {
  test.skip(target === "start", "namespace pages on Start: L3-09");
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

test("add, check and remove a custom domain @hosting", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  test.skip(target === "start", "namespace pages on Start: L3-09");
  const hostingId = `h${tenant.id}`;
  await createHosting(getPool(), {
    id: hostingId,
    namespaceId: tenant.namespaceId,
    slug: `flow-${tenant.id}`,
  });
  const domain = `flow-${tenant.id}.e2e.test`;
  const domains = async () =>
    (
      await getPool().query<{ slug: string; verified: boolean }>(
        `select slug, verified from "Domain" where "hostingId" = $1`,
        [hostingId],
      )
    ).rows;
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/hosting`,
  );
  await page.getByRole("tab", { name: "Advanced" }).click();
  await page.getByPlaceholder("example.com").fill(domain);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  // the status check verifies it with Vercel and records the result
  const card = page.getByPlaceholder("example.com").locator("xpath=../..");
  await card.locator('[data-slot="tooltip-trigger"]').hover();
  await expect(page.getByRole("tooltip")).toContainText("Valid Configuration");
  await expect.poll(domains).toEqual([{ slug: domain, verified: true }]);

  // refresh, remove
  await card.getByRole("button").last().click();
  await expect(page.getByText("Domain removed successfully")).toBeVisible();
  await expect(page.getByPlaceholder("example.com")).toHaveValue("");
  await expect.poll(domains).toEqual([]);

  // a domain already set shows on the next visit
  const second = { id: `n2${tenant.id}`, slug: `ns2-${tenant.id}` };
  await createNamespace(getPool(), {
    ...second,
    organizationId: tenant.organizationId,
  });
  await createHosting(getPool(), {
    id: `h2${tenant.id}`,
    namespaceId: second.id,
    slug: `flow2-${tenant.id}`,
    domain: `set-${tenant.id}.e2e.test`,
  });
  await page.goto(`/${tenant.organizationSlug}/${second.slug}/hosting`);
  await page.getByRole("tab", { name: "Advanced" }).click();
  await expect(page.getByPlaceholder("example.com")).toHaveValue(
    `set-${tenant.id}.e2e.test`,
  );
  expect(pageErrors).toEqual([]);
});

test("members see the hosting but only admins enable or change it, or its domain @hosting", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  test.skip(target === "start", "namespace pages on Start: L3-09");
  const member = {
    id: `um${tenant.id}`,
    email: `member-${tenant.id}@e2e.test`,
  };
  await createUser(getPool(), member);
  await addMember(getPool(), {
    organizationId: tenant.organizationId,
    userId: member.id,
    role: "member",
  });
  const hostings = async () =>
    (
      await getPool().query<{ title: string }>(
        `select title from "Hosting" where "namespaceId" = $1`,
        [tenant.namespaceId],
      )
    ).rows;
  await loginAs(member.id, { activeOrganizationId: tenant.organizationId });
  const hostingPage = `/${tenant.organizationSlug}/${tenant.namespaceSlug}/hosting`;

  // not enabled: the empty state, and enabling is refused
  await page.goto(hostingPage);
  await page.getByRole("button", { name: "Enable" }).click();
  await expect(page.getByText(MEMBER_REFUSED)).toBeVisible();
  expect(await hostings()).toEqual([]);
  expect(pageErrors).toEqual([]);

  await createHosting(getPool(), {
    id: `h${tenant.id}`,
    namespaceId: tenant.namespaceId,
    slug: `member-${tenant.id}`,
    title: "Set by an admin",
  });
  await page.reload();
  await expect(page.getByLabel("Title")).toHaveValue("Set by an admin");
  await page.getByLabel("Title").fill("Changed by a member");
  await page.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText(MEMBER_REFUSED)).toBeVisible();
  expect(await hostings()).toEqual([{ title: "Set by an admin" }]);

  // nor set a custom domain
  await page.getByRole("tab", { name: "Advanced" }).click();
  await page.getByPlaceholder("example.com").fill(`m-${tenant.id}.e2e.test`);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(MEMBER_REFUSED).last()).toBeVisible();
  expect(
    (
      await getPool().query(`select id from "Domain" where "hostingId" = $1`, [
        `h${tenant.id}`,
      ])
    ).rows,
  ).toEqual([]);
  expect(pageErrors).toEqual([]);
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
