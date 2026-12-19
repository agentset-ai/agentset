/** Billing pages render for a free org and a paying org (fake Stripe). */
import { fakes } from "../fakes/client";
import { expect, test } from "../support/fixtures";
import { createTenant, getPool } from "../support/world";

test("free org: plan, usage and upgrade options @billing", async ({
  page,
  loginAs,
  pageErrors,
}) => {
  const tenant = await createTenant(getPool(), { prefix: "bf", plan: "free" });
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/billing`);
  await expect(page.getByRole("heading", { name: "Free Plan" })).toBeVisible();
  await expect(page.getByRole("main").getByText("Retrievals")).toBeVisible();

  await page.getByRole("link", { name: "Upgrade", exact: true }).click();
  await expect(page).toHaveURL(`/${tenant.organizationSlug}/billing/upgrade`);
  await expect(page.getByRole("heading", { name: "Plans" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Pro" })).toBeVisible();

  await page.goto(`/${tenant.organizationSlug}/billing/invoices`);
  await expect(page.getByText("No invoices found")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("paying org: plan and invoices from Stripe @billing", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const customer = `cus_e2e_${tenant.id}`;
  await getPool().query(
    `update organization set "stripeId" = $1 where id = $2`,
    [customer, tenant.organizationId],
  );
  await fakes.seedInvoices(customer, [
    {
      id: `in_e2e_${tenant.id}`,
      object: "invoice",
      amount_paid: 4900,
      created: Date.UTC(2026, 10, 1) / 1000,
      invoice_pdf: `https://pay.e2e.invalid/${tenant.id}.pdf`,
    },
  ]);
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/billing`);
  await expect(page.getByRole("heading", { name: "Pro Plan" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Upgrade", exact: true }),
  ).toHaveCount(0);

  await page.getByRole("link", { name: "View invoices" }).click();
  await expect(page).toHaveURL(`/${tenant.organizationSlug}/billing/invoices`);
  await expect(page.getByText("Agentset subscription")).toBeVisible();
  await expect(page.getByText("$49", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: /View invoice/ }),
  ).toHaveAttribute("href", `https://pay.e2e.invalid/${tenant.id}.pdf`);
  expect(pageErrors).toEqual([]);
});

test("paying org: Manage payment methods leaves for the Stripe portal @billing", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  await getPool().query(
    `update organization set "stripeId" = $1 where id = $2`,
    [`cus_e2e_${tenant.id}`, tenant.organizationId],
  );
  const portal = "https://billing.stripe.e2e.invalid/session";
  await page.route(`${portal}**`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<h1>Stripe portal</h1>" }),
  );
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/billing`);
  await expect(
    page.getByRole("heading", { name: "Payment methods", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await page.waitForURL(portal);
  await expect(
    page.getByRole("heading", { name: "Stripe portal" }),
  ).toBeVisible();
  expect(pageErrors).toEqual([]);
});
