/**
 * Webhooks: create, send a test event (queued to the fake Trigger.dev),
 * delete; edit (namespace filter, new secret, disable and enable); the
 * delivery log; members see webhooks but never the signing secret and
 * cannot change them.
 */
import type { Page } from "@playwright/test";

import { redisCommand } from "@agentset/test-utils/redis";

import type { Tenant } from "../support/world";
import { eventually, fakes } from "../fakes/client";
import { region } from "../support/config";
import { harness, redisToken } from "../support/env";
import { expect, test } from "../support/fixtures";
import {
  addMember,
  createUser,
  createWebhook,
  getPool,
  uid,
} from "../support/world";

/** What the worker will deliver: inline (US) or parked in Redis (EU). */
const deliveredPayload = async (run: { payload: unknown }) => {
  const body = JSON.parse(String(run.payload)) as {
    json: { eventId: string; payload?: unknown };
  };
  if (region !== "eu") return JSON.stringify(body.json);
  expect(body.json.payload).toBeUndefined();
  const stored = await redisCommand<string | null>(
    ["GET", `webhook-event:${body.json.eventId}`],
    { token: redisToken, url: harness.srhUrl },
  );
  return JSON.stringify(stored);
};

test("create a webhook, send a test event, delete it @webhooks", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const url = `https://hooks.e2e.test/${tenant.id}`;

  await page.goto(`/${tenant.organizationSlug}/webhooks`);
  await page.getByRole("link", { name: "Create your first webhook" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Flow hook");
  await page.getByLabel("URL", { exact: true }).fill(url);
  await page
    .getByRole("checkbox", { name: "Document ready", exact: true })
    .check();
  await page
    .getByRole("checkbox", { name: "Ingest job queued", exact: true })
    .check();
  await page.getByRole("button", { name: "Create webhook" }).click();

  await expect(page).toHaveURL(`/${tenant.organizationSlug}/webhooks`);
  const card = page.getByRole("link", { name: /Flow hook/ });
  await expect(card).toContainText(url);

  const { rows } = await getPool().query<{ id: string; triggers: string[] }>(
    `select id, triggers from "Webhook" where "organizationId" = $1`,
    [tenant.organizationId],
  );
  expect(rows).toHaveLength(1);
  expect([...rows[0]!.triggers].sort()).toEqual([
    "document.ready",
    "ingest_job.queued",
  ]);

  await card.click();
  await expect(page).toHaveURL(
    `/${tenant.organizationSlug}/webhooks/${rows[0]!.id}`,
  );
  await page
    .getByRole("button")
    .filter({ has: page.locator("svg.lucide-ellipsis") })
    .click();
  await page.getByRole("menuitem", { name: "Send test event" }).click();
  const modal = page.getByRole("dialog");
  await modal.getByRole("combobox").click();
  await page.getByRole("option", { name: "Document ready" }).click();
  await modal.getByRole("button", { name: "Send test webhook" }).click();
  await expect(page.getByText("Test webhook sent")).toBeVisible();

  const [run] = await eventually(() =>
    fakes.runs({ taskId: "send-webhook", contains: rows[0]!.id }),
  );
  expect(await deliveredPayload(run!)).toContain("document.ready");

  await page
    .getByRole("button")
    .filter({ has: page.locator("svg.lucide-ellipsis") })
    .click();
  await page.getByRole("menuitem", { name: "Delete webhook" }).click();
  await page.getByPlaceholder("Flow hook").fill("Flow hook");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page).toHaveURL(`/${tenant.organizationSlug}/webhooks`);
  await expect(page.getByText("No webhooks yet")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

/** A webhook of the tenant's organization with a known signing secret. */
const seedWebhook = async (tenant: Tenant) => {
  const webhook = {
    id: `wh_e2e${tenant.id}`,
    name: "Seeded hook",
    secret: `whsec_e2e_${tenant.id}_secret`,
  };
  await createWebhook(getPool(), {
    ...webhook,
    organizationId: tenant.organizationId,
  });
  return webhook;
};

const webhookRow = async (id: string) =>
  (
    await getPool().query<{
      name: string;
      secret: string;
      disabledAt: Date | null;
    }>(`select name, secret, "disabledAt" from "Webhook" where id = $1`, [id])
  ).rows[0];

const webhookNamespaceIds = async (id: string) =>
  (
    await getPool().query<{ namespaceId: string }>(
      `select "namespaceId" from "NamespaceWebhook" where "webhookId" = $1`,
      [id],
    )
  ).rows.map((row) => row.namespaceId);

const openWebhookMenu = (page: Page) =>
  page
    .getByRole("button")
    .filter({ has: page.locator("svg.lucide-ellipsis") })
    .click();

test("edit a webhook: rename, namespace filter, new secret, disable and enable @webhooks", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const webhook = await seedWebhook(tenant);
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/webhooks/${webhook.id}/edit`);
  await expect(page.getByText(webhook.secret, { exact: true })).toBeVisible();
  await page.getByLabel("Name", { exact: true }).fill("Edited hook");
  await page
    .getByRole("checkbox", { name: `Namespace ${tenant.id}`, exact: true })
    .check();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Webhook updated")).toBeVisible();
  await expect(page).toHaveURL(
    `/${tenant.organizationSlug}/webhooks/${webhook.id}`,
  );
  expect((await webhookRow(webhook.id))?.name).toBe("Edited hook");
  // stored as the raw namespace id, whichever form the dashboard sent
  expect(await webhookNamespaceIds(webhook.id)).toEqual([tenant.namespaceId]);

  // the saved filter shows as checked again
  await page.goto(`/${tenant.organizationSlug}/webhooks/${webhook.id}/edit`);
  await expect(
    page.getByRole("checkbox", { name: `Namespace ${tenant.id}`, exact: true }),
  ).toBeChecked();

  await page
    .getByRole("button")
    .filter({ has: page.locator("svg.lucide-refresh-cw") })
    .click();
  await expect(page.getByText("Secret regenerated")).toBeVisible();
  const { secret } = (await webhookRow(webhook.id))!;
  expect(secret).not.toBe(webhook.secret);
  await expect(page.getByText(secret, { exact: true })).toBeVisible();

  await openWebhookMenu(page);
  await page.getByRole("menuitem", { name: "Disable webhook" }).click();
  await expect(page.getByText("Webhook disabled")).toBeVisible();
  await expect(page.getByText("Disabled", { exact: true })).toBeVisible();
  expect((await webhookRow(webhook.id))?.disabledAt).not.toBeNull();

  await openWebhookMenu(page);
  await page.getByRole("menuitem", { name: "Enable webhook" }).click();
  await expect(page.getByText("Webhook enabled")).toBeVisible();
  await expect(page.getByText("Enabled", { exact: true })).toBeVisible();
  expect((await webhookRow(webhook.id))?.disabledAt).toBeNull();
  expect(pageErrors).toEqual([]);
});

test("the delivery log lists a webhook's events @webhooks", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const webhook = await seedWebhook(tenant);
  const eventId = `evt_e2e${tenant.id}`;
  await fakes.seedWebhookEvents(webhook.id, [
    {
      event_id: eventId,
      webhook_id: webhook.id,
      task_id: `run_e2e${tenant.id}`,
      event: "document.ready",
      url: `https://hooks.e2e.test/${webhook.id}`,
      http_status: 200,
      request_body: JSON.stringify({ id: eventId, event: "document.ready" }),
      response_body: "delivered",
      timestamp: "2026-11-01 10:00:00",
    },
  ]);
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/webhooks/${webhook.id}`);
  if (region === "eu") {
    await expect(
      page.getByText("Delivery logs aren't available in this region"),
    ).toBeVisible();
  } else {
    await page.getByRole("button", { name: /document\.ready/ }).click();
    await expect(page.getByText(eventId, { exact: true })).toBeVisible();
    await expect(page.getByText("delivered", { exact: true })).toBeVisible();
  }
  expect(pageErrors).toEqual([]);
});

test("members see webhooks without the signing secret and cannot change them @webhooks", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const webhook = await seedWebhook(tenant);
  const id = uid();
  const member = { id: `umember${id}`, email: `member-${id}@e2e.test` };
  await createUser(getPool(), member);
  await addMember(getPool(), {
    organizationId: tenant.organizationId,
    userId: member.id,
    role: "member",
  });
  // every API response the dashboard receives, whichever transport
  const bodies: Promise<string>[] = [];
  page.on("response", (response) => {
    if (/\/api\/(trpc|rpc)\//.test(response.url())) {
      bodies.push(response.text().catch(() => ""));
    }
  });
  await loginAs(member.id, { activeOrganizationId: tenant.organizationId });

  await page.goto(`/${tenant.organizationSlug}/webhooks`);
  await expect(page.getByRole("link", { name: /Seeded hook/ })).toBeVisible();

  await page.goto(`/${tenant.organizationSlug}/webhooks/${webhook.id}/edit`);
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(
    "Seeded hook",
  );
  await expect(page.getByText("Signing secret")).toHaveCount(0);

  await openWebhookMenu(page);
  await page.getByRole("menuitem", { name: "Disable webhook" }).click();
  await expect(
    page.locator('[data-sonner-toast][data-type="error"]'),
  ).toBeVisible();
  expect((await webhookRow(webhook.id))?.disabledAt).toBeNull();

  const received = await Promise.all(bodies);
  expect(received.length).toBeGreaterThan(0);
  expect(received.filter((body) => body.includes(webhook.secret))).toEqual([]);
  expect(pageErrors).toEqual([]);
});
