/** Webhooks: create, send a test event (queued to the fake Trigger.dev), delete. */
import { redisCommand } from "@agentset/test-utils/redis";

import { eventually, fakes } from "../fakes/client";
import { region } from "../support/config";
import { harness, redisToken } from "../support/env";
import { expect, test } from "../support/fixtures";
import { getPool } from "../support/world";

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
