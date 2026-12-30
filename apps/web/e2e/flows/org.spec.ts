/**
 * Organization flows: create an org, switch orgs, see the team, delete the
 * org, manage API keys (admins only) and read the default key (admins only).
 */
import { eventually, fakes } from "../fakes/client";
import { API_KEY_PREFIX, HOSTS } from "../support/config";
import { expect, test } from "../support/fixtures";
import { bearer, hostRequest, JSON_ACCEPT } from "../support/http";
import {
  addMember,
  createApiKey,
  createInvitation,
  createOrganization,
  createUser,
  getPool,
  uid,
} from "../support/world";

/** A user of the tenant's organization with `role`. */
const addTenantUser = async (organizationId: string, role: string) => {
  const id = uid();
  const user = { id: `u${role}${id}`, email: `${role}-${id}@e2e.test` };
  await createUser(getPool(), user);
  await addMember(getPool(), { organizationId, userId: user.id, role });
  return user;
};

test("a new user creates their first organization @org", async ({
  page,
  loginAs,
  pageErrors,
}) => {
  const id = uid();
  const userId = `uorg${id}`;
  await createUser(getPool(), { id: userId, email: `org-${id}@e2e.test` });
  await loginAs(userId);

  await page.goto("/");
  await expect(page).toHaveURL("/create-organization");
  // the form is server-rendered: typing before hydration never reaches
  // React, so the slug stays empty
  await expect(async () => {
    await page.getByLabel("Name", { exact: true }).fill(`Flow Org ${id}`);
    await expect(page.getByLabel("Slug")).toHaveValue(`flow-org-${id}`, {
      timeout: 1_000,
    });
  }).toPass();
  await page.getByRole("button", { name: "Create" }).click();

  await expect(page).toHaveURL(`/flow-org-${id}`);
  await expect(
    page.getByRole("button", { name: "New Namespace" }).first(),
  ).toBeVisible();

  const { rows } = await getPool().query<{ role: string; plan: string }>(
    `select m.role, o.plan from member m join organization o on o.id = m."organizationId"
     where m."userId" = $1 and o.slug = $2`,
    [userId, `flow-org-${id}`],
  );
  expect(rows).toEqual([{ role: "owner", plan: "free" }]);
  expect(pageErrors).toEqual([]);
});

test("API keys: create, use, delete @org", async ({
  page,
  tenant,
  loginAs,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  await page.goto(`/${tenant.organizationSlug}/settings/api-keys`);

  await page.getByRole("button", { name: "New API key" }).click();
  await page.getByLabel("Label").fill("Flow key");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "Here is your API Key" }),
  ).toBeVisible();
  const shown = await dialog.locator("pre").innerText();
  const key = new RegExp(`${API_KEY_PREFIX}\\w+`).exec(shown)?.[0];
  if (!key) throw new Error("no API key in the dialog");
  await page.keyboard.press("Escape");

  const row = page.getByRole("row", { name: /Flow key/ });
  await expect(row).toBeVisible();

  const list = await hostRequest(HOSTS.api, "/v1/namespace", {
    headers: { ...JSON_ACCEPT, ...bearer(key) },
  });
  expect(list.status).toBe(200);
  expect(list.json<{ data: { id: string }[] }>().data.map((n) => n.id)).toEqual(
    [`ns_${tenant.namespaceId}`],
  );

  await row.getByRole("button").click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("API key deleted")).toBeVisible();
  await expect(row).toHaveCount(0);

  const { rowCount } = await getPool().query(
    `select 1 from "OrganizationApiKey" where "organizationId" = $1 and label = 'Flow key'`,
    [tenant.organizationId],
  );
  expect(rowCount).toBe(0);
});

test("the org switcher lists the user's organizations @org", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const other = { id: `o2${tenant.id}`, slug: `org2-${tenant.id}` };
  await createOrganization(getPool(), {
    ...other,
    name: `Second ${tenant.id}`,
  });
  await addMember(getPool(), {
    organizationId: other.id,
    userId: tenant.user.id,
    role: "member",
  });
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}`);
  await page
    .locator('[data-sidebar="menu-button"][aria-haspopup="menu"]')
    .first()
    .click();
  const menu = page.getByRole("menu");
  await expect(menu.getByText("Organizations")).toBeVisible();
  await expect(
    menu.getByRole("menuitem", { name: tenant.organizationSlug }),
  ).toBeVisible();
  await menu.getByRole("menuitem", { name: `Second ${tenant.id}` }).click();
  await expect(page).toHaveURL(`/${other.slug}`);
  expect(pageErrors).toEqual([]);
});

test("the team page lists members and pending invitations @org", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const member = await addTenantUser(tenant.organizationId, "member");
  const invitee = `invitee-${tenant.id}@e2e.test`;
  await createInvitation(getPool(), {
    id: `inv${tenant.id}`,
    organizationId: tenant.organizationId,
    email: invitee,
    inviterId: tenant.user.id,
  });
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/team`);
  for (const email of [tenant.user.email, member.email, invitee]) {
    await expect(page.getByText(email, { exact: true })).toBeVisible();
  }
  expect(pageErrors).toEqual([]);
});

test("an admin deletes the organization @org", async ({
  page,
  tenant,
  loginAs,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/settings/danger`);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByPlaceholder(tenant.organizationSlug)
    .fill(tenant.organizationSlug);
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Organization deleted")).toBeVisible();

  const { rows } = await getPool().query<{ status: string }>(
    `select status from organization where id = $1`,
    [tenant.organizationId],
  );
  expect(rows).toEqual([{ status: "DELETING" }]);
  const runs = await eventually(() =>
    fakes.runs({
      taskId: "delete-organization-job",
      contains: tenant.organizationId,
    }),
  );
  expect(runs).toHaveLength(1);
});

test("members get no API keys page @org", async ({ page, tenant, loginAs }) => {
  const member = await addTenantUser(tenant.organizationId, "member");
  await loginAs(member.id, { activeOrganizationId: tenant.organizationId });

  await page.goto(`/${tenant.organizationSlug}/settings/api-keys`);
  await expect(
    page.getByText("You are not authorized to view this page"),
  ).toBeVisible();
});

test("only admins read the default key in the API examples @org", async ({
  page,
  tenant,
  loginAs,
}) => {
  const defaultKey = await createApiKey(getPool(), {
    organizationId: tenant.organizationId,
    label: "Default API Key",
  });
  const member = await addTenantUser(tenant.organizationId, "member");
  const documents = `/${tenant.organizationSlug}/${tenant.namespaceSlug}/documents`;
  const apiDialog = async () => {
    await page.goto(documents);
    await page.getByRole("button", { name: "Ingest via API" }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Ingest via API" }),
    ).toBeVisible();
    return dialog;
  };

  // the owner reads the default key in the API examples
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  await expect(await apiDialog()).toContainText(`Bearer ${defaultKey}`);

  // a member gets placeholders, and no API keys page
  await page.context().clearCookies();
  await loginAs(member.id, { activeOrganizationId: tenant.organizationId });
  const dialog = await apiDialog();
  await expect(dialog).toContainText("Bearer <token>");
  await expect(dialog).not.toContainText(defaultKey);
  await expect(
    dialog.getByRole("link", { name: "Create API Key" }),
  ).toBeVisible();
});
