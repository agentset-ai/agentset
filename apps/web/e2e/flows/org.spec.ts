/** Organization flows: create an org, manage API keys. */
import { API_KEY_PREFIX, HOSTS } from "../support/config";
import { expect, test } from "../support/fixtures";
import { bearer, hostRequest, JSON_ACCEPT } from "../support/http";
import { createUser, getPool, uid } from "../support/world";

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
  await page.getByLabel("Name", { exact: true }).fill(`Flow Org ${id}`);
  await expect(page.getByLabel("Slug")).toHaveValue(`flow-org-${id}`);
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
