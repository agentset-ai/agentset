/**
 * Namespace flows in the dashboard: create a namespace, upload a file
 * (presigned PUT to the fake bucket), see the job and documents, search in
 * the playground, chat with the mock model.
 */
import { eventually, fakes } from "../fakes/client";
import { DEFAULT_CHAT_REPLY } from "../fakes/providers";
import { region } from "../support/config";
import { expect, test } from "../support/fixtures";
import {
  createDocument,
  getPool,
  uid,
  vectorNamespaceName,
} from "../support/world";

const namespaceId = async (organizationId: string, slug: string) => {
  const { rows } = await getPool().query<{ id: string }>(
    `select id from namespace where "organizationId" = $1 and slug = $2`,
    [organizationId, slug],
  );
  if (!rows[0]) throw new Error(`namespace ${slug} not found`);
  return rows[0].id;
};

test("create a namespace, upload a file, follow the job, search @namespace", async ({
  page,
  tenant,
  loginAs,
}) => {
  test.slow();
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const slug = `flow-${uid()}`;

  // create through the dialog with the recommended settings
  await page.goto(`/${tenant.organizationSlug}`);
  await page.getByRole("button", { name: "New Namespace" }).first().click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Name", { exact: true }).fill(`Flow ${slug}`);
  await create.getByLabel("Slug").fill(slug);
  await create.getByRole("button", { name: "Next" }).click();
  if (region === "eu") {
    // no managed vector stores: embeddings (managed default) → own Turbopuffer
    await expect(
      create.getByRole("heading", { name: "Embeddings" }),
    ).toBeVisible();
    await create.getByRole("button", { name: "Next" }).click();
    await expect(
      create.getByRole("heading", { name: "Vector Store" }),
    ).toBeVisible();
    await create.getByLabel(/Api Key/).fill("tpuf-e2e-key");
    await create.getByRole("combobox").click();
    await page.getByRole("option", { name: "aws-eu-central-1" }).click();
    await create.getByRole("button", { name: "Create" }).click();
  } else {
    await create.getByRole("button", { name: "Use Recommended" }).click();
  }
  await expect(page).toHaveURL(
    `/${tenant.organizationSlug}/${slug}/quick-start`,
  );
  const nsId = await namespaceId(tenant.organizationId, slug);

  // upload: presigned PUT (proxied to the fakes) + BATCH ingest job
  await page.goto(`/${tenant.organizationSlug}/${slug}/documents`);
  await page.getByRole("button", { name: "Ingest", exact: true }).click();
  const ingest = page.getByRole("dialog");
  await expect(
    ingest.getByRole("heading", { name: "Ingest Content" }),
  ).toBeVisible();
  await ingest.locator('input[type="file"]').setInputFiles({
    name: "flow-notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Release notes for the e2e flow"),
  });
  await expect(ingest.getByLabel("Name (optional)")).toHaveValue(
    "flow-notes.txt",
  );
  await ingest.getByRole("button", { name: "Ingest", exact: true }).click();
  await expect(ingest).toBeHidden();

  const stored = await eventually(() => fakes.s3(`namespaces/${nsId}/`));
  expect(stored).toHaveLength(1);
  expect(stored[0]!.key).toMatch(/flow-notes.*\.txt$/);
  const runs = await eventually(() =>
    fakes.runs({
      taskId: "trigger-ingestion-job",
      contains: tenant.organizationId,
    }),
  );
  expect(runs).toHaveLength(1);

  await page.getByRole("tab", { name: "Jobs" }).click();
  await expect(
    page.getByRole("row", { name: /flow-notes\.txt.*Queued/ }),
  ).toBeVisible();

  // the worker is not part of e2e: record its result, then list documents
  const { rows } = await getPool().query<{ id: string }>(
    `select id from ingest_job where "namespaceId" = $1`,
    [nsId],
  );
  await createDocument(getPool(), {
    id: `d${uid()}`,
    ingestJobId: rows[0]!.id,
    namespaceId: nsId,
    name: "flow-notes.txt",
  });
  await page.reload();
  await expect(page.getByRole("tab", { name: "Documents" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(
    page.getByRole("row", { name: /flow-notes\.txt/ }),
  ).toBeVisible();

  // playground search over the fake vector store
  await fakes.seedVectors(vectorNamespaceName(nsId), [
    { id: "flow-1", text: "Release notes for the e2e flow" },
    { id: "flow-2", text: "Unrelated chunk" },
  ]);
  await page.goto(`/${tenant.organizationSlug}/${slug}/playground/search`);
  await page
    .getByPlaceholder("Enter your search query to explore chunks...")
    .fill("release notes");
  await page.getByRole("button", { name: "Explore" }).click();
  await expect(page.getByText("Release notes for the e2e flow")).toBeVisible();
});

test("playground chat answers with the mock model @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  await fakes.seedVectors(vectorNamespaceName(tenant.namespaceId), [
    { id: "chat-1", text: "Agentset namespaces hold your documents" },
  ]);
  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/playground`,
  );
  await page.getByPlaceholder("Send a message...").fill("What is a namespace?");
  await page.keyboard.press("Enter");
  await expect(page.getByText("What is a namespace?")).toBeVisible();
  await expect(page.getByText(DEFAULT_CHAT_REPLY)).toBeVisible({
    timeout: 30_000,
  });
  expect(pageErrors).toEqual([]);
});
