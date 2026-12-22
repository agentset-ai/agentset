/**
 * Documents and ingest jobs in the dashboard: ingest text, read the job's
 * config, re-ingest and delete the job; files dropped on the uploader (a
 * typeless file gets its type from its extension; a file whose extension the
 * presign refuses is rejected at the drop; a drop over the limit is rejected
 * whole); a refused ingest's reason
 * (RT-C7); the documents list with the file's
 * properties, a job's documents, the chunks drawer, file downloads and
 * deletes. The worker is not part of e2e: jobs stay queued, documents are
 * seeded.
 */
import type { Page } from "@playwright/test";

import { eventually, fakes } from "../fakes/client";
import { expect, test } from "../support/fixtures";
import {
  createDocument,
  createIngestJob,
  getPool,
  uid,
} from "../support/world";

const status = async (table: "ingest_job" | "document", id: string) => {
  const { rows } = await getPool().query<{ status: string }>(
    `select status from ${table} where id = $1`,
    [id],
  );
  return rows[0]?.status;
};

/** The row's actions menu (its last button). */
const openActions = async (page: Page, name: RegExp) => {
  await page.getByRole("row", { name }).getByRole("button").last().click();
};

test("ingest text, read the job's config, re-ingest and delete the job @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const name = `flow-${uid()}.txt`;

  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/documents`,
  );
  await page.getByRole("button", { name: "Ingest", exact: true }).click();
  const ingest = page.getByRole("dialog");
  await ingest.getByRole("tab", { name: "Text" }).click();
  await ingest.getByLabel("File Name").fill(name);
  await ingest
    .getByRole("textbox", { name: "Text" })
    .fill("Text ingested by the e2e flow");
  await ingest.getByRole("button", { name: "Additional Settings" }).click();
  await ingest.getByLabel("Chunk Size").fill("512");
  await ingest.getByRole("button", { name: "Ingest", exact: true }).click();
  await expect(ingest).toBeHidden();
  await expect(page.getByText("Text ingestion job created")).toBeVisible();

  const { rows } = await getPool().query<{ id: string }>(
    `select id from ingest_job where "namespaceId" = $1 and name = $2`,
    [tenant.namespaceId, name],
  );
  expect(rows).toHaveLength(1);
  const jobId = rows[0]!.id;
  expect(
    await eventually(() =>
      fakes.runs({ taskId: "trigger-ingestion-job", contains: jobId }),
    ),
  ).toHaveLength(1);

  await page.getByRole("tab", { name: "Jobs" }).click();
  const row = new RegExp(`${name.slice(0, 20)}.*Queued`);
  await expect(page.getByRole("row", { name: row })).toBeVisible();

  // the config the job was created with
  await page
    .getByRole("row", { name: row })
    .getByRole("button", { name: "View" })
    .click();
  const config = page.getByRole("dialog");
  await expect(
    config.getByRole("heading", { name: "Job Config" }),
  ).toBeVisible();
  await expect(config.getByText(/"chunkSize": 512/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(config).toBeHidden();

  await openActions(page, row);
  await page.getByRole("menuitem", { name: "Re-ingest" }).click();
  await expect(page.getByText("Job re-ingestion started")).toBeVisible();
  await expect
    .poll(() => status("ingest_job", jobId))
    .toBe("QUEUED_FOR_RESYNC");
  expect(
    await eventually(() =>
      fakes.runs({ taskId: "re-ingest-job", contains: jobId }),
    ),
  ).toHaveLength(1);

  await openActions(page, new RegExp(name.slice(0, 20)));
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const confirm = page.getByRole("dialog");
  await confirm.getByPlaceholder(name).fill(name);
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Job queued for deletion")).toBeVisible();
  await expect
    .poll(() => status("ingest_job", jobId))
    .toBe("QUEUED_FOR_DELETE");
  expect(
    await eventually(() =>
      fakes.runs({ taskId: "delete-ingest-job", contains: jobId }),
    ),
  ).toHaveLength(1);
  expect(pageErrors).toEqual([]);
});

test("files dropped on the uploader upload with their type, typeless ones typed by extension, refused extensions rejected at the drop @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const files = {
    md: { name: `drop-${uid()}.md`, type: "text/markdown" },
    // browsers often leave these typeless; the presign refuses an empty type
    msg: { name: `drop-${uid()}.msg`, type: "application/vnd.ms-outlook" },
    epub: { name: `drop-${uid()}.epub`, type: "application/epub+zip" },
  };

  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/documents`,
  );
  await page.getByRole("button", { name: "Ingest", exact: true }).click();
  const ingest = page.getByRole("dialog");
  await expect(
    ingest.getByRole("heading", { name: "Ingest Content" }),
  ).toBeVisible();

  // text, but an extension the presign refuses
  const log = `drop-${uid()}.log`;

  const dataTransfer = await page.evaluateHandle(
    ({ files: { md, msg, epub }, log }) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File(["# Dropped"], md.name, { type: md.type }));
      transfer.items.add(new File(["Dropped mail"], msg.name));
      transfer.items.add(new File(["Dropped book"], epub.name));
      transfer.items.add(
        new File(["Dropped log"], log, { type: "text/plain" }),
      );
      return transfer;
    },
    { files, log },
  );
  await ingest
    .locator('input[type="file"]')
    .locator("..")
    .dispatchEvent("drop", { dataTransfer });
  for (const { name } of Object.values(files)) {
    await expect(ingest.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(
    page.getByText(`File ${log} was rejected`, { exact: true }),
  ).toBeVisible();
  await expect(ingest.getByText(log, { exact: true })).toHaveCount(0);
  await ingest.getByRole("button", { name: "Ingest", exact: true }).click();
  await expect(ingest).toBeHidden();
  await expect(page.getByText("File ingestion job created")).toBeVisible();

  const stored = await eventually(() =>
    fakes.s3(`namespaces/${tenant.namespaceId}/`),
  );
  expect(
    Object.fromEntries(
      stored.map(({ key, contentType }) => [
        key.slice(key.lastIndexOf(".") + 1),
        contentType,
      ]),
    ),
  ).toEqual({ md: files.md.type, msg: files.msg.type, epub: files.epub.type });
  const { rows } = await getPool().query<{
    payload: { items: { fileName: string }[] };
  }>(`select payload from ingest_job where "namespaceId" = $1`, [
    tenant.namespaceId,
  ]);
  expect(rows).toHaveLength(1);
  expect(rows[0]!.payload.items.map(({ fileName }) => fileName).sort()).toEqual(
    Object.values(files)
      .map(({ name }) => name)
      .sort(),
  );
  expect(pageErrors).toEqual([]);
});

test("a drop over the uploader's 100 files is rejected whole @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const names = Array.from({ length: 101 }, (_, i) => `drop-${i}-${uid()}.md`);

  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/documents`,
  );
  await page.getByRole("button", { name: "Ingest", exact: true }).click();
  const ingest = page.getByRole("dialog");
  await expect(
    ingest.getByRole("heading", { name: "Ingest Content" }),
  ).toBeVisible();

  const dataTransfer = await page.evaluateHandle((names) => {
    const transfer = new DataTransfer();
    for (const name of names) {
      transfer.items.add(
        new File(["# Dropped"], name, { type: "text/markdown" }),
      );
    }
    return transfer;
  }, names);
  await ingest
    .locator('input[type="file"]')
    .locator("..")
    .dispatchEvent("drop", { dataTransfer });
  // the toasts come from the same drop handler that sets the file list
  await expect(
    page.getByText(`File ${names.at(-1)} was rejected`, { exact: true }),
  ).toBeVisible();
  await expect(ingest.getByRole("button", { name: "Remove file" })).toHaveCount(
    0,
  );
  expect(pageErrors).toEqual([]);
});

test("an ingest refused for the plan's pages toasts the reason @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const setOrganization = (totalPages: number) =>
    getPool().query(
      `update organization set plan = 'free', "pagesLimit" = 10, "totalPages" = $2 where id = $1`,
      [tenant.organizationId, totalPages],
    );
  await setOrganization(0);
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/documents`,
  );
  await page.getByRole("button", { name: "Ingest", exact: true }).click();
  const ingest = page.getByRole("dialog");
  await ingest.getByRole("tab", { name: "Text" }).click();
  await ingest.getByLabel("File Name").fill("over-the-limit.txt");
  await ingest.getByRole("textbox", { name: "Text" }).fill("Over the limit");
  // the limit is reached after the page loaded its organization
  await setOrganization(10);
  await ingest.getByRole("button", { name: "Ingest", exact: true }).click();

  await expect(
    page.getByText(/reached your\s+limit of 10 pages on the Free plan/),
  ).toBeVisible();
  await expect(ingest).toBeVisible();
  const { rows } = await getPool().query(
    `select id from ingest_job where "namespaceId" = $1`,
    [tenant.namespaceId],
  );
  expect(rows).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test("the documents list shows file properties, a job's documents, chunks, downloads and deletes @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const id = uid();
  const jobs = { report: `jr${id}`, other: `jo${id}` };
  const docs = {
    report: { id: `dr${id}`, name: `report-${id}.pdf` },
    other: { id: `do${id}`, name: `other-${id}.md` },
  };
  const fileKey = `namespaces/${tenant.namespaceId}/${docs.report.name}`;
  for (const jobId of Object.values(jobs)) {
    await createIngestJob(getPool(), {
      id: jobId,
      namespaceId: tenant.namespaceId,
      name: jobId === jobs.report ? "Report job" : "Other job",
    });
  }
  await createDocument(getPool(), {
    ...docs.report,
    ingestJobId: jobs.report,
    namespaceId: tenant.namespaceId,
    source: { type: "MANAGED_FILE", key: fileKey },
    documentProperties: { fileSize: 2048, mimeType: "application/pdf" },
  });
  await createDocument(getPool(), {
    ...docs.other,
    ingestJobId: jobs.other,
    namespaceId: tenant.namespaceId,
  });
  await fakes.putObject(
    `namespaces/${tenant.namespaceId}/documents/${docs.report.id}/chunks.json`,
    JSON.stringify({
      metadata: { filename: docs.report.name },
      chunks: [
        { id: "chunk-1", text: "First chunk of the e2e report", metadata: {} },
      ],
    }),
  );
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/documents`,
  );
  const report = page.getByRole("row", { name: new RegExp(docs.report.name) });
  await expect(report).toBeVisible();
  await expect(
    page.getByRole("row", { name: new RegExp(docs.other.name) }),
  ).toBeVisible();

  // the file's type, from its stored properties
  await report.getByRole("button").first().hover();
  await expect(page.getByRole("tooltip")).toContainText("application/pdf");

  // a job's documents
  await page.getByRole("tab", { name: "Jobs" }).click();
  await page
    .getByRole("row", { name: /Report job/ })
    .getByRole("button", { name: "Expand" })
    .click();
  const jobDocuments = page.getByRole("dialog");
  await expect(jobDocuments).toContainText(`job_${jobs.report}`);
  await expect(
    jobDocuments.getByRole("row", { name: new RegExp(docs.report.name) }),
  ).toBeVisible();
  await expect(
    jobDocuments.getByRole("row", { name: new RegExp(docs.other.name) }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(jobDocuments).toBeHidden();
  await page.getByRole("tab", { name: "Documents" }).click();

  // chunks from the document's chunks file
  await report.getByRole("button", { name: "View" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText(docs.report.name)).toBeVisible();
  await expect(drawer.getByText("First chunk of the e2e report")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();

  // the uploaded file, through a presigned URL
  await openActions(page, new RegExp(docs.report.name));
  const popup = page.waitForEvent("popup");
  await page.getByRole("menuitem", { name: "Download File" }).click();
  await (await popup).waitForURL((url) => url.pathname.endsWith(fileKey));

  await openActions(page, new RegExp(docs.report.name));
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const confirm = page.getByRole("dialog");
  await confirm.getByPlaceholder(docs.report.name).fill(docs.report.name);
  await confirm.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Document queued for deletion")).toBeVisible();
  await expect
    .poll(() => status("document", docs.report.id))
    .toBe("QUEUED_FOR_DELETE");
  expect(
    await eventually(() =>
      fakes.runs({ taskId: "delete-document-job", contains: docs.report.id }),
    ),
  ).toHaveLength(1);
  expect(pageErrors).toEqual([]);
});
