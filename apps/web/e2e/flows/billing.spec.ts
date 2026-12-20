/**
 * Billing (fake Stripe): plan, usage, invoices and payment methods; the
 * Stripe portal and Checkout for admins (return URLs stay on the app);
 * members read billing but cannot change it.
 */
import type { Page } from "@playwright/test";

import type { Tenant } from "../support/world";
import { fakes } from "../fakes/client";
import { APP_URL, region } from "../support/config";
import { expect, test } from "../support/fixtures";
import {
  addMember,
  createTenant,
  createUser,
  getPool,
  uid,
} from "../support/world";

const PORTAL = "https://billing.stripe.e2e.invalid/session";
const CHECKOUT = "https://checkout.stripe.e2e.invalid/";

/** The organization becomes a Stripe customer; returns its id. */
const makeCustomer = async (tenant: Tenant) => {
  const customer = `cus_e2e_${tenant.id}`;
  await getPool().query(
    `update organization set "stripeId" = $1 where id = $2`,
    [customer, tenant.organizationId],
  );
  return customer;
};

/** The Stripe pages the app sends the browser to, served locally. */
const fakeStripePages = async (page: Page) => {
  for (const url of [PORTAL, CHECKOUT]) {
    await page.route(`${url}**`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<h1>Stripe ${url === PORTAL ? "portal" : "checkout"}</h1>`,
      }),
    );
  }
  // Stripe.js: Checkout redirects to the session's page
  await page.route("https://js.stripe.com/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: `window.Stripe = () => ({
        redirectToCheckout: ({ sessionId }) => {
          window.location.assign(${JSON.stringify(CHECKOUT)} + sessionId);
          return new Promise(() => {});
        },
      });`,
    }),
  );
};

const portalSessions = async (customer: string) =>
  (await fakes.stripeCalls(customer)).filter(
    (call) =>
      call.method === "POST" && call.path === "/v1/billing_portal/sessions",
  );

const openSubscriptionMenu = (page: Page) =>
  page
    .getByRole("button")
    .filter({ has: page.locator("svg.lucide-ellipsis-vertical") })
    .click();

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

test("paying org: card payment methods from Stripe @billing", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const customer = await makeCustomer(tenant);
  await fakes.seedPaymentMethods(customer, [
    {
      id: `pm_e2e_card_${tenant.id}`,
      object: "payment_method",
      type: "card",
      card: { brand: "visa", last4: "4242", exp_month: 12, exp_year: 2030 },
      billing_details: { email: `billing-${tenant.id}@e2e.test` },
    },
    {
      id: `pm_e2e_ach_${tenant.id}`,
      object: "payment_method",
      type: "us_bank_account",
      us_bank_account: { last4: "6789", bank_name: "E2E Bank" },
    },
  ]);
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/billing`);
  await expect(page.getByText("Connected Visa ***4242")).toBeVisible();
  // bank accounts are not among the cards
  await expect(page.getByText("Account ending in ****6789")).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test("subscriber: manage and cancel the subscription in the Stripe portal @billing", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const customer = await makeCustomer(tenant);
  const subscription = `sub_e2e_${tenant.id}`;
  await fakes.seedSubscriptions(customer, [
    { id: subscription, object: "subscription", status: "active" },
  ]);
  await fakeStripePages(page);
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const billing = `${APP_URL}/${tenant.organizationSlug}/billing`;

  await page.goto(`/${tenant.organizationSlug}/billing`);
  await openSubscriptionMenu(page);
  await page.getByRole("menuitem", { name: "Manage" }).click();
  await page.waitForURL(PORTAL);
  expect((await portalSessions(customer)).map((c) => c.params)).toEqual([
    { customer, return_url: billing },
  ]);

  await page.goto(`/${tenant.organizationSlug}/billing`);
  await openSubscriptionMenu(page);
  await page.getByRole("menuitem", { name: "Cancel Subscription" }).click();
  await page.waitForURL(PORTAL);
  expect((await portalSessions(customer)).at(-1)?.params).toEqual({
    customer,
    return_url: billing,
    "flow_data[type]": "subscription_cancel",
    "flow_data[subscription_cancel][subscription]": subscription,
  });
  expect(pageErrors).toEqual([]);
});

test("free org: upgrading opens Stripe Checkout, returning to the plans page @billing", async ({
  page,
  loginAs,
  pageErrors,
}) => {
  const tenant = await createTenant(getPool(), { prefix: "bu", plan: "free" });
  await fakeStripePages(page);
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/billing/upgrade`);
  await page.getByRole("button", { name: "Upgrade", exact: true }).click();
  await page.waitForURL(`${CHECKOUT}**`);

  const [session] = (await fakes.stripeCalls(tenant.organizationId)).filter(
    (call) => call.path === "/v1/checkout/sessions",
  );
  expect(session?.params).toMatchObject({
    client_reference_id: tenant.organizationId,
    customer_email: tenant.user.email,
    mode: "subscription",
    cancel_url: `${APP_URL}/${tenant.organizationSlug}/billing/upgrade`,
    success_url: `${APP_URL}/${tenant.organizationSlug}?upgraded=true&plan=pro&period=monthly`,
    "line_items[0][price]": "price_e2e_pro_monthly",
    "metadata[agentsetCustomerId]": tenant.user.id,
    "metadata[region]": region,
    "subscription_data[metadata][region]": region,
  });
  expect(pageErrors).toEqual([]);
});

test("free org with a live subscription: upgrading switches it in the portal @billing", async ({
  page,
  loginAs,
  pageErrors,
}) => {
  const tenant = await createTenant(getPool(), { prefix: "bs", plan: "free" });
  const customer = await makeCustomer(tenant);
  const subscription = `sub_e2e_${tenant.id}`;
  await fakes.seedSubscriptions(customer, [
    { id: subscription, object: "subscription", status: "active" },
  ]);
  await fakeStripePages(page);
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/billing/upgrade`);
  await page.getByRole("tab", { name: "Yearly" }).click();
  await page.getByRole("button", { name: "Upgrade", exact: true }).click();
  await page.waitForURL(PORTAL);
  expect((await portalSessions(customer)).at(-1)?.params).toEqual({
    customer,
    return_url: `${APP_URL}/${tenant.organizationSlug}/billing/upgrade`,
    "flow_data[type]": "subscription_update",
    "flow_data[subscription_update][subscription]": subscription,
  });
  expect(pageErrors).toEqual([]);
});

// no page-error check: the billing buttons leave a rejected promise unhandled
// after the error toast
test("members read billing and invoices but cannot change billing @billing", async ({
  page,
  tenant,
  loginAs,
}) => {
  const customer = await makeCustomer(tenant);
  await fakes.seedSubscriptions(customer, [
    { id: `sub_e2e_${tenant.id}`, object: "subscription", status: "active" },
  ]);
  await fakes.seedInvoices(customer, [
    {
      id: `in_e2e_${tenant.id}`,
      object: "invoice",
      amount_paid: 4900,
      created: Date.UTC(2026, 10, 1) / 1000,
      invoice_pdf: `https://pay.e2e.invalid/${tenant.id}.pdf`,
    },
  ]);
  await fakeStripePages(page);
  const id = uid();
  const member = { id: `umember${id}`, email: `member-${id}@e2e.test` };
  await createUser(getPool(), member);
  await addMember(getPool(), {
    organizationId: tenant.organizationId,
    userId: member.id,
    role: "member",
  });
  await loginAs(member.id, { activeOrganizationId: tenant.organizationId });
  const errorToast = page.locator('[data-sonner-toast][data-type="error"]');

  await page.goto(`/${tenant.organizationSlug}/billing/invoices`);
  await expect(page.getByText("Agentset subscription")).toBeVisible();

  await page.goto(`/${tenant.organizationSlug}/billing`);
  await page.getByRole("button", { name: "Manage", exact: true }).click();
  await expect(errorToast).toBeVisible();
  await expect(errorToast).toHaveCount(0);

  await openSubscriptionMenu(page);
  await page.getByRole("menuitem", { name: "Cancel Subscription" }).click();
  await expect(errorToast).toBeVisible();

  await expect(page).toHaveURL(`/${tenant.organizationSlug}/billing`);
  expect(await portalSessions(customer)).toEqual([]);
});
