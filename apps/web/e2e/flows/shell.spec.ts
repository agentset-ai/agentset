/**
 * The app shell, the same on both builds (L3-07, L3-08): the document head
 * of the shared page table (src/lib/seo.ts: title, description, Open Graph
 * and Twitter tags, charset, viewport, manifest, icons) on the auth and
 * dashboard pages, a hosting's own title and icon, the 404 page (alone,
 * never inside the dashboard), hosting logos (EU: from the assets host only),
 * PostHog capture through the app's proxy (US) and PostHog's lazy scripts
 * kept out of <body>, which React hydrates (US).
 */
import type { Page } from "@playwright/test";
import { devices } from "@playwright/test";

import { eventually, fakes } from "../fakes/client";
import { APP_URL } from "../support/config";
import { region } from "../support/env";
import { expect, test } from "../support/fixtures";
import {
  createHosting,
  createNamespace,
  getPool,
  uid,
  WORLD,
} from "../support/world";

const DESCRIPTION =
  "The open-source RAG platform: built-in citations, deep research, 22+ file formats, partitions, MCP server, and more.";
const IMAGE = "https://agentset.ai/og/cover.png";
const APP_ICONS = ["/icons/favicon-32x32.png", "/icons/favicon-16x16.png"];

/** 1×1 PNG served for the logo hosts below. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

const meta = (page: Page, key: string) =>
  page.locator(`head meta[name="${key}"], head meta[property="${key}"]`);

/** Each tag once with the given content, or absent (`null`). */
const expectTags = async (page: Page, tags: Record<string, string | null>) => {
  for (const [key, content] of Object.entries(tags)) {
    const tag = meta(page, key);
    if (content === null) {
      await expect(tag, key).toHaveCount(0);
    } else {
      await expect(tag, key).toHaveCount(1);
      await expect(tag, key).toHaveAttribute("content", content);
    }
  }
};

const icons = (page: Page) =>
  page
    .locator('head link[rel="icon"]')
    .evaluateAll((links) => links.map((link) => link.getAttribute("href")));

test("login page head: page title, metadata defaults, manifest, icons @smoke @auth", async ({
  page,
}) => {
  await page.goto("/login");
  await expect(page).toHaveTitle("Login");
  await expect(page.locator("head meta[charset]")).toHaveAttribute(
    "charset",
    /^utf-8$/i,
  );
  await expectTags(page, {
    viewport: "width=device-width, initial-scale=1",
    description: DESCRIPTION,
    robots: null,
    // the page title, as Next gives a page with a title only
    "og:title": "Login",
    "og:description": DESCRIPTION,
    "og:image": IMAGE,
    "twitter:card": "summary_large_image",
    "twitter:title": "Login",
    "twitter:description": DESCRIPTION,
    "twitter:image": IMAGE,
  });
  await expect(page.locator('head link[rel="manifest"]')).toHaveAttribute(
    "href",
    "/manifest.webmanifest",
  );
  expect(await icons(page)).toEqual(APP_ICONS);
});

test("create-organization page title @smoke", async ({ page, loginAs }) => {
  await loginAs(WORLD.owner.id, { activeOrganizationId: WORLD.org.id });
  await page.goto("/create-organization");
  await expect(page).toHaveTitle("Create Organization");
  await expectTags(page, {
    description: DESCRIPTION,
    "og:title": "Create Organization",
    "twitter:title": "Create Organization",
  });
  expect(await icons(page)).toEqual(APP_ICONS);
});

/** Dashboard pages and their titles: the root's where Next had none. */
const DASHBOARD_TITLES: [path: string, title: string][] = [
  ["", "Agentset Console"],
  ["/team", "Team | Agentset"],
  ["/settings", "Settings | Agentset"],
  ["/settings/api-keys", "API Keys | Agentset"],
  ["/settings/danger", "Danger | Agentset"],
  ["/billing", "Billing | Agentset"],
  ["/billing/invoices", "Agentset Console"],
  ["/billing/upgrade", "Agentset Console"],
  ["/webhooks", "Webhooks | Agentset"],
  ["/webhooks/new", "Agentset Console"],
];

test("dashboard page titles @org", async ({
  page,
  tenant,
  loginAs,
  pageErrors,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const pages = [
    ...DASHBOARD_TITLES.map(
      ([path, title]) => [`/${tenant.organizationSlug}${path}`, title] as const,
    ),
    ["/profile", "Profile | General"] as const,
    ["/profile/security", "Profile | Security"] as const,
  ];
  for (const [path, title] of pages) {
    // not "load": twelve pages in a row, and a page's load can wait on
    // PostHog's lazily loaded scripts through the app's proxy (US)
    await page.goto(path, { waitUntil: "domcontentloaded" });
    // the page's header: rendered, so its head is too
    await expect(
      page.getByRole("heading", { level: 1 }).first(),
      path,
    ).toBeVisible();
    await expect(page, path).toHaveTitle(title);
  }

  await page.goto(`/${tenant.organizationSlug}/team`, {
    waitUntil: "domcontentloaded",
  });
  await expect(page).toHaveTitle("Team | Agentset");
  await expectTags(page, {
    description: DESCRIPTION,
    "og:title": "Team",
    "twitter:title": "Team",
  });
  await page.goto("/profile", { waitUntil: "domcontentloaded" });
  await expect(page).toHaveTitle("Profile | General");
  await expectTags(page, {
    description: DESCRIPTION,
    "og:title": "Profile | General",
    "twitter:title": "Profile | General",
  });
  expect(pageErrors).toEqual([]);
});

test("an organization the user is not in is the 404 page, without the dashboard @org", async ({
  page,
  tenant,
  loginAs,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  await page.goto(`/${WORLD.org.slug}/team`);
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  await expect(page.locator('[data-sidebar="sidebar"]')).toHaveCount(0);
  await expect(page.getByText(WORLD.owner.email)).toHaveCount(0);
});

test("an unknown page of an organization is the 404 page, without the dashboard @org", async ({
  page,
  tenant,
  loginAs,
}) => {
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  for (const path of [
    "/settings/no-such-page",
    "/webhooks/wh_x/no-such-page",
  ]) {
    const response = await page.goto(`/${tenant.organizationSlug}${path}`);
    expect(response?.status(), path).toBe(404);
    await expect(
      page.getByRole("heading", { name: "Page not found" }),
      path,
    ).toBeVisible();
    await expect(page.locator('[data-sidebar="sidebar"]'), path).toHaveCount(0);
  }
});

test("a hosting page has the hosting's title, image and icon @smoke @hosting", async ({
  page,
  tenant,
}) => {
  const slug = `head-${tenant.id}`;
  const title = `Head ${tenant.id}`;
  const logo = `https://assets.e2e.invalid/logos/${tenant.id}.png`;
  await createHosting(getPool(), {
    id: `h${tenant.id}`,
    namespaceId: tenant.namespaceId,
    slug,
    title,
    logo,
  });

  await page.goto(`/a/${slug}`);
  await expect(page).toHaveTitle(`${title} | Agentset`);
  await expectTags(page, {
    description: DESCRIPTION,
    "og:title": title,
    "og:image": logo,
    "twitter:title": title,
    "twitter:image": logo,
  });
  expect(await icons(page)).toEqual([logo]);
});

test("an unknown app page is the 404 page, not indexed @smoke", async ({
  page,
  loginAs,
}) => {
  await loginAs(WORLD.owner.id, { activeOrganizationId: WORLD.org.id });
  const response = await page.goto("/no/such/page");
  expect(response?.status()).toBe(404);
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  await expect(page).toHaveTitle("Agentset Console");
  await expectTags(page, {
    robots: "noindex",
    "og:title": "Agentset Console",
    "twitter:title": "Agentset Console",
  });
  await expect(
    page.getByRole("link", { name: "Go back home" }),
  ).toHaveAttribute("href", "/");
});

test("hosting logos load from the assets host; other hosts on US only @hosting", async ({
  page,
  context,
  tenant,
}) => {
  await context.route(/^https:\/\/(assets|images)\.e2e\.invalid\//, (route) =>
    route.fulfill({ contentType: "image/png", body: PNG }),
  );
  const assetsLogo = `https://assets.e2e.invalid/logos/${tenant.id}.png`;
  const otherLogo = `https://images.e2e.invalid/logos/${tenant.id}.png`;
  await createHosting(getPool(), {
    id: `h${tenant.id}`,
    namespaceId: tenant.namespaceId,
    slug: `logo-${tenant.id}`,
    logo: assetsLogo,
  });
  const other = { id: `n2${tenant.id}`, slug: `ns2-${tenant.id}` };
  await createNamespace(getPool(), {
    ...other,
    organizationId: tenant.organizationId,
  });
  await createHosting(getPool(), {
    id: `h2${tenant.id}`,
    namespaceId: other.id,
    slug: `logo2-${tenant.id}`,
    logo: otherLogo,
  });

  const logo = page.locator('img[alt="Logo"]');
  await page.goto(`/a/logo-${tenant.id}`);
  await expect(logo).toHaveAttribute("src", assetsLogo);
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(1);

  await page.goto(`/a/logo2-${tenant.id}`);
  await expect(page.getByRole("button", { name: "New Chat" })).toBeVisible();
  if (region === "eu") {
    await expect(logo).toHaveCount(0);
  } else {
    await expect(logo).toHaveAttribute("src", otherLogo);
  }
});

test("PostHog captures the page view through the app's proxy (US) @smoke", async ({
  browser,
}) => {
  test.skip(region === "eu", "no product analytics on EU");
  // a context of its own: Chromium stalls intercepted POSTs that are
  // redirected (Next's trailing-slash 308 on `/e/`), and the shared one
  // intercepts the S3 uploads
  const context = await browser.newContext({
    ...devices["Desktop Chrome"],
    baseURL: APP_URL,
  });
  // PostHog drops the events of automated browsers
  await context.addInitScript(() => {
    for (const key of ["webdriver", "userAgentData"]) {
      Object.defineProperty(Navigator.prototype, key, { get: () => undefined });
    }
  });
  const page = await context.newPage();
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));

  const marker = uid();
  await page.goto(`/login?e2e=${marker}`);
  const [capture] = await eventually(async () =>
    (await fakes.posthog()).filter((call) =>
      call.events.some(
        (event) => event.event === "$pageview" && event.url?.includes(marker),
      ),
    ),
  );
  expect(capture?.host).toBe("us.i.posthog.com");

  // the browser talks to the app's proxy, never to PostHog itself
  expect(
    requests.some((url) => url.startsWith(`${APP_URL}/_proxy/posthog/ingest/`)),
  ).toBe(true);
  expect(
    requests.filter((url) => new URL(url).hostname.endsWith("posthog.com")),
  ).toEqual([]);
  await context.close();
});

test("PostHog's lazy scripts stay out of <body>: the first client navigation survives one that fails to load (US) @smoke", async ({
  page,
  tenant,
  loginAs,
}) => {
  test.skip(region === "eu", "no product analytics on EU");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("ERR_BLOCKED"))
      errors.push(message.text());
  });
  // a content blocker on the versioned extension scripts: PostHog removes
  // the failed <script> and loads its fallback URL
  await page.route(
    /\/_proxy\/posthog\/ingest\/static\/\d+\.\d+\.\d+\//,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.abort("blockedbyclient");
    },
  );
  // a slow device: PostHog injects its script before React hydrates the
  // document (with the script in <body>, React adopts it as next-themes'
  // <script> and the navigation's insertBefore throws once it is removed)
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 20 });
  await loginAs(tenant.user.id, {
    activeOrganizationId: tenant.organizationId,
  });
  const fallback = page.waitForRequest(
    /\/_proxy\/posthog\/ingest\/static\/surveys\.js\?v=/,
  );
  await page.goto(`/${tenant.organizationSlug}`);
  await fallback;
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });

  await page
    .locator('[data-sidebar="sidebar"]')
    .getByRole("link", { name: "Team", exact: true })
    .click();
  await expect(page).toHaveURL(`/${tenant.organizationSlug}/team`);
  await expect(
    page.getByText(tenant.user.email, { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Something went wrong!" }),
  ).toHaveCount(0);
  expect(errors).toEqual([]);

  // React never sees them: with the race lost, the navigation above passes
  // either way
  await expect(
    page.locator('body > script[src*="/_proxy/posthog/"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('head > script[src*="/_proxy/posthog/"]').first(),
  ).toBeAttached();
});
