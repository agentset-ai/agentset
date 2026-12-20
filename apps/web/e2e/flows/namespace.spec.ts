/**
 * Namespace flows in the dashboard: create a namespace, upload a file
 * (presigned PUT to the fake bucket), see the job and documents, search in
 * the playground, chat with the mock model (a scripted search step, a
 * citation, regenerate, new chat; a chat that follows a namespace switch);
 * switch and delete namespaces, taken slugs, onboarding progress, sample
 * namespaces; the not-found page of a missing namespace and the
 * playground's search limit. The namespace,
 * document, job and upload calls run on oRPC with prefixed ids (`ns_…`,
 * `job_…`, `doc_…`); the chat route gets the prefixed namespace id too.
 */
import { eventually, fakes } from "../fakes/client";
import { DEFAULT_CHAT_REPLY } from "../fakes/providers";
import { region } from "../support/config";
import { expect, test } from "../support/fixtures";
import {
  addMember,
  createDocument,
  createNamespace,
  createOrganization,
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

test("playground chat: a search step, a cited answer, regenerate, new chat @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const token = uid();
  const chunk = {
    id: `doc${tenant.id}#c1`,
    documentId: `doc${tenant.id}`,
    sequence_number: 0,
    filename: "handbook.pdf",
    text: "Namespaces keep each tenant's documents apart.",
  };
  await fakes.seedVectors(vectorNamespaceName(tenant.namespaceId), [chunk]);
  await fakes.scriptChat(token, [
    {
      tool: "search",
      input: { query: "namespaces", mode: "semantic", label: "Namespaces" },
    },
    { text: `Namespaces isolate documents <citation ids="${chunk.id}" />` },
    { text: "A regenerated answer." },
  ]);
  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/playground`,
  );
  await page
    .getByPlaceholder("Send a message...")
    .fill(`What is a namespace? [e2e-script:${token}]`);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Namespaces isolate documents")).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText("Searched 1 source")).toBeVisible();

  // the citation opens the chunk it cites
  await page.getByRole("button", { name: "handbook.pdf" }).click();
  const source = page.getByRole("dialog");
  await expect(
    source.getByRole("heading", { name: "handbook.pdf" }),
  ).toBeVisible();
  await expect(source.getByText(chunk.text)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(source).toBeHidden();

  // regenerate replaces the answer
  await page.getByRole("button", { name: "Regenerate" }).click();
  await expect(page.getByText("A regenerated answer.")).toBeVisible();
  await expect(page.getByText("Namespaces isolate documents")).toHaveCount(0);

  // new chat (the icon button left of the parameters)
  await page
    .getByRole("button")
    .filter({ has: page.locator("svg.lucide-plus") })
    .click();
  await expect(page.getByText("Welcome to the playground")).toBeVisible();
  await expect(page.getByText("A regenerated answer.")).toHaveCount(0);

  // search, answer, regenerated answer
  const steps = (await fakes.providerCalls("azure")).filter(
    (c) =>
      c.operation === "responses" && JSON.stringify(c.body).includes(token),
  );
  expect(steps).toHaveLength(3);
  expect(JSON.stringify(steps[1]!.body)).toContain(chunk.text);
  expect(pageErrors).toEqual([]);
});

test("playground chat follows a namespace switch @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const second = { id: `n2${tenant.id}`, slug: `ns2-${tenant.id}` };
  await createNamespace(getPool(), {
    ...second,
    organizationId: tenant.organizationId,
    name: `Second ${tenant.id}`,
  });
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const [first, next] = [uid(), uid()];
  await fakes.scriptChat(first, [{ text: "An answer from the first one." }]);
  await fakes.scriptChat(next, [{ text: "An answer from the second one." }]);
  const send = async (token: string) => {
    await page
      .getByPlaceholder("Send a message...")
      .fill(`Which namespace? [e2e-script:${token}]`);
    const request = page.waitForRequest(
      (req) => req.method() === "POST" && req.url().includes("/api/chat?"),
    );
    await page.keyboard.press("Enter");
    return new URL((await request).url()).searchParams.get("namespaceId");
  };

  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/playground`,
  );
  expect(await send(first)).toBe(`ns_${tenant.namespaceId}`);
  await expect(page.getByText("An answer from the first one.")).toBeVisible({
    timeout: 30_000,
  });

  // same route, another namespace: a new chat with that namespace
  await page
    .getByRole("button", { name: `Namespace ${tenant.id}`, exact: true })
    .click();
  await page.getByRole("menuitem", { name: `Second ${tenant.id}` }).click();
  await expect(page).toHaveURL(
    `/${tenant.organizationSlug}/${second.slug}/playground`,
  );
  await expect(page.getByText("Welcome to the playground")).toBeVisible();
  await expect(page.getByText("An answer from the first one.")).toHaveCount(0);
  expect(await send(next)).toBe(`ns_${second.id}`);
  await expect(page.getByText("An answer from the second one.")).toBeVisible({
    timeout: 30_000,
  });
  expect(pageErrors).toEqual([]);
});

test("switch namespaces, delete one @namespace", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  const second = { id: `n2${tenant.id}`, slug: `ns2-${tenant.id}` };
  await createNamespace(getPool(), {
    ...second,
    organizationId: tenant.organizationId,
    name: `Second ${tenant.id}`,
  });
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  await page.goto(`/${tenant.organizationSlug}/${tenant.namespaceSlug}`);
  await page
    .getByRole("button", { name: `Namespace ${tenant.id}`, exact: true })
    .click();
  await page.getByRole("menuitem", { name: `Second ${tenant.id}` }).click();
  await expect(page).toHaveURL(`/${tenant.organizationSlug}/${second.slug}`);
  await expect(
    page.getByRole("heading", { name: `Second ${tenant.id}` }),
  ).toBeVisible();

  await page.goto(`/${tenant.organizationSlug}/${second.slug}/settings/danger`);
  await expect(page).toHaveTitle("Danger | Agentset");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByPlaceholder(`Second ${tenant.id}`)
    .fill(`Second ${tenant.id}`);
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Namespace deleted")).toBeVisible();
  await expect(page).toHaveURL(`/${tenant.organizationSlug}`);
  await expect(
    page.getByRole("link", { name: new RegExp(`^Namespace ${tenant.id} `) }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: new RegExp(`^Second ${tenant.id} `) }),
  ).toHaveCount(0);

  const { rows } = await getPool().query<{ status: string }>(
    `select status from namespace where id = $1`,
    [second.id],
  );
  expect(rows).toEqual([{ status: "DELETING" }]);
  expect(pageErrors).toEqual([]);
});

test("a missing or deleted namespace shows the not-found page @namespace", async ({
  page,
  tenant,
  loginAs,
}) => {
  await createNamespace(getPool(), {
    id: `nd${tenant.id}`,
    slug: `gone-${tenant.id}`,
    organizationId: tenant.organizationId,
    status: "DELETING",
  });
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });

  // a 404 is final: the page appears without retries; the whole page, no
  // dashboard frame around it
  for (const path of [
    `nope-${tenant.id}`,
    `gone-${tenant.id}`,
    `gone-${tenant.id}/documents`,
  ]) {
    await page.goto(`/${tenant.organizationSlug}/${path}`);
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Documents" })).toHaveCount(0);
  }
});

test("the playground search stops at the organization's search limit @namespace", async ({
  page,
  tenant,
  loginAs,
}) => {
  await getPool().query(
    `UPDATE organization SET "searchUsage" = "searchLimit" WHERE id = $1`,
    [tenant.organizationId],
  );
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/playground/search`,
  );
  await page
    .getByPlaceholder("Enter your search query to explore chunks...")
    .fill("over the limit");
  await page.getByRole("button", { name: "Explore" }).click();
  await expect(
    page.getByText(/You've reached your monthly limit of \d+ retrievals/),
  ).toBeVisible();
});

test("the create dialog rejects a taken slug @namespace", async ({
  page,
  tenant,
  loginAs,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  await page.goto(`/${tenant.organizationSlug}`);
  await page.getByRole("button", { name: "New Namespace" }).first().click();
  const create = page.getByRole("dialog");
  await create.getByLabel("Name", { exact: true }).fill("Taken");
  await create.getByLabel("Slug").fill(tenant.namespaceSlug);
  await create.getByRole("button", { name: "Next" }).click();
  await expect(create.getByText("Slug is already taken")).toBeVisible();
});

test("quick start shows the onboarding progress @namespace", async ({
  page,
  tenant,
  loginAs,
}) => {
  await getPool().query(
    `UPDATE namespace SET "totalIngestJobs" = 1 WHERE id = $1`,
    [tenant.namespaceId],
  );
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  await page.goto(
    `/${tenant.organizationSlug}/${tenant.namespaceSlug}/quick-start`,
  );
  // ingested, never used the playground: the playground is the next step
  await expect(page.locator('[aria-current="step"]')).toContainText(
    "Playground",
  );
});

test("create a sample namespace from a template @namespace", async ({
  page,
  loginAs,
  tenant,
}) => {
  test.skip(region === "eu", "no sample namespaces in the EU region");
  // an organization without namespaces shows the templates
  const org = { id: `oe${tenant.id}`, slug: `empty-${tenant.id}` };
  await createOrganization(getPool(), org);
  await addMember(getPool(), {
    organizationId: org.id,
    userId: tenant.user.id,
  });
  await loginAs(tenant.user.id, { activeOrganizationId: org.id });

  await page.goto(`/${org.slug}`);
  await expect(page.getByText("Create your first namespace")).toBeVisible();
  await page.getByRole("button", { name: /Academic Research/ }).click();
  await expect(page).toHaveURL(new RegExp(`/${org.slug}/[a-z-]+/documents$`));

  const { rows } = await getPool().query<{ id: string; demoId: string }>(
    `select id, "demoId" from namespace where "organizationId" = $1`,
    [org.id],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]!.demoId).toBeTruthy();
  const runs = await eventually(() =>
    fakes.runs({ taskId: "seed-demo-namespace", contains: rows[0]!.id }),
  );
  expect(runs).toHaveLength(1);
});
