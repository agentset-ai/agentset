/**
 * Host matrix H1–N2 (R:NAS §3.8): how each host + path + session is routed,
 * recorded on the current Next proxy. HTTP rows use a raw request with a
 * `Host` header; N1/N2 drive the browser. Replayed on Start from L3-04
 * (E2E_TARGET=start); expected changes there are F-3/M-1/M-12, M-3 (an
 * unknown hosting is a 404), R:SS§5.3b (a public hosting's `/login` goes
 * home with any query) and F4 (the invitation page sends a visitor
 * without a session to `/login` with a 307; Next streams its loading page
 * first) only, each a row's `start` override. X7: hosting updates reach
 * the next request.
 */
import type { RawResponse } from "../support/http";
import type { Tenant } from "../support/world";
import { login } from "../support/auth";
import { HOSTS, port } from "../support/config";
import { region, target } from "../support/env";
import { expect, settle, test } from "../support/fixtures";
import { bearer, hostRequest, HTML, JSON_ACCEPT } from "../support/http";
import { createHosting, getPool, WORLD } from "../support/world";

type Principal = "owner" | "alice" | "bob" | "bad";

const visibleText = (html: string) =>
  html
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

interface Row {
  id: string;
  desc: string;
  host: string;
  path: string;
  as?: Principal;
  headers?: Record<string, string>;
  status: number;
  /** exact Location header */
  location?: string;
  /** text the page or body must contain */
  contains?: string | RegExp;
  check?: (res: RawResponse) => void;
  tags?: string[];
  /** expected on Start where it differs, or why Start skips the row */
  start?: Partial<Pick<Row, "status" | "location" | "contains">> | Skip;
}

interface Skip {
  skip: string;
}

const HOSTING = ["@start"];

const PAGE = {
  dashboardLogin: "Schedule a demo",
  hostingLogin: "Send login code",
  hostingNotFound: "The hosting you are looking for does not exist",
  hostingChat: "New Chat",
  notAllowed: "not authorized to access this page",
  notFound: "Page not found",
  invitation: "Organization Invitation",
};

const { app, api, publicDomain, protectedDomain, plainDomain, unknownDomain } =
  HOSTS;

/** the response deletes the session cookie (a cookie with no session) */
const deletesSessionCookie = (r: RawResponse) =>
  expect(r.headers["set-cookie"] ?? []).toContainEqual(
    expect.stringMatching(/^__Secure-better-auth\.session_token=;.*Max-Age=0/i),
  );

const pub = WORLD.hosting.public.slug;
const sec = WORLD.hosting.protected.slug;

const staticRows = (host: string): Row[] => [
  {
    id: "H1",
    desc: "favicon",
    host,
    tags: ["@start"],
    path: "/favicon.ico",
    status: 200,
    check: (r) => expect(r.headers["content-type"]).toMatch(/image/),
  },
  {
    id: "H1",
    desc: "icon",
    host,
    tags: ["@start"],
    path: "/icons/favicon-32x32.png",
    status: 200,
    check: (r) => expect(r.headers["content-type"]).toBe("image/png"),
  },
  {
    id: "H1",
    desc: "stale Next build asset",
    host,
    tags: ["@start"],
    path: "/_next/static/chunks/e2e-stale.js",
    status: 404,
  },
  {
    id: "H1",
    desc: "unknown icon",
    host,
    tags: ["@start"],
    path: "/icons/e2e-missing",
    status: 404,
  },
  {
    id: "H1",
    desc: "unknown proxy path",
    host,
    tags: ["@start"],
    path: "/_proxy/e2e-missing",
    status: 404,
  },
  {
    id: "H1",
    desc: "robots",
    host,
    tags: ["@start"],
    path: "/robots.txt",
    status: 200,
    check: (r) => expect(r.headers["content-type"]).toMatch(/text\/plain/),
  },
  {
    id: "H1",
    desc: "sitemap",
    host,
    tags: ["@start"],
    path: "/sitemap.xml",
    status: 200,
    contains: "urlset",
  },
  {
    id: "H1",
    desc: "manifest",
    host,
    tags: ["@start"],
    path: "/manifest.webmanifest",
    status: 200,
    contains: "Agentset",
  },
  {
    id: "H1",
    desc: "openapi",
    host,
    tags: ["@start"],
    path: "/openapi.json",
    status: 200,
    contains: '"openapi"',
  },
];

const ROWS: Row[] = [
  // H1 static and metadata files are served on every host
  ...staticRows(app),
  ...staticRows(api),
  ...staticRows(publicDomain),
  {
    id: "H1",
    desc: "/api/* on a custom domain",
    host: publicDomain,
    path: "/api/health",
    status: 200,
    contains: '"healthy"',
    tags: ["@smoke", "@start"],
  },

  // H2 preview hosts are app hosts on both regions (F-3; US looked them up
  // as a hosting before L3-01)
  {
    id: "H2",
    desc: `*.vercel.app is the app host (${region.toUpperCase()})`,
    host: HOSTS.preview,
    path: "/",
    headers: HTML,
    status: 307,
    location: "/login",
  },
  {
    id: "H2",
    desc: `*.vercel.app sitemap lists the app host (${region.toUpperCase()})`,
    host: HOSTS.preview,
    path: "/sitemap.xml",
    status: 200,
    contains: `<loc>https://${app}</loc>`,
  },

  // A1–A4 app host
  {
    id: "A1",
    desc: "/ without cookie",
    host: app,
    path: "/",
    headers: HTML,
    status: 307,
    location: "/login",
    tags: ["@smoke"],
  },
  {
    id: "A1",
    desc: "dashboard path without cookie",
    host: app,
    path: `/${WORLD.org.slug}`,
    headers: HTML,
    status: 307,
    location: "/login",
  },
  {
    id: "A1",
    desc: "/login without cookie",
    host: app,
    path: "/login",
    headers: HTML,
    status: 200,
    contains: PAGE.dashboardLogin,
  },
  {
    id: "A1",
    desc: "/invitation/* without cookie",
    host: app,
    path: "/invitation/unknown",
    headers: HTML,
    status: 200,
    contains: PAGE.invitation,
    // F4: the loader redirects before the page renders
    start: {
      status: 307,
      location: "/login?r=%2Finvitation%2Funknown",
      contains: undefined,
    },
  },
  {
    id: "A1",
    desc: "/loginx counts as /login (prefix match, no redirect)",
    host: app,
    path: "/loginx",
    headers: HTML,
    status: 200,
  },
  {
    id: "A2",
    desc: "/login with cookie",
    host: app,
    path: "/login",
    as: "owner",
    headers: HTML,
    status: 307,
    location: "/",
  },
  {
    id: "A2",
    desc: "/login?r= with cookie ignores r",
    host: app,
    path: "/login?r=%2Fprofile",
    as: "owner",
    headers: HTML,
    status: 307,
    location: "/",
  },
  {
    id: "A3",
    desc: "/ → active org",
    host: app,
    path: "/",
    as: "owner",
    headers: HTML,
    status: 307,
    location: `/${WORLD.org.slug}`,
    tags: ["@smoke"],
  },
  {
    id: "A3",
    desc: "/ without membership → create org",
    host: app,
    path: "/",
    as: "bob",
    headers: HTML,
    status: 307,
    location: "/create-organization",
  },
  {
    id: "A3",
    desc: "/ with an invalid session deletes the cookie",
    host: app,
    path: "/",
    as: "bad",
    headers: HTML,
    status: 307,
    location: "/login",
    check: deletesSessionCookie,
  },
  {
    id: "A3",
    desc: "/login with an invalid session renders login, deletes the cookie",
    host: app,
    path: "/login",
    as: "bad",
    headers: HTML,
    status: 200,
    contains: PAGE.dashboardLogin,
    check: deletesSessionCookie,
  },
  {
    id: "A4",
    desc: "dashboard path",
    host: app,
    path: `/${WORLD.org.slug}`,
    as: "owner",
    headers: HTML,
    status: 200,
  },
  {
    id: "A4",
    desc: "dashboard path, Accept JSON: the page",
    host: app,
    path: `/${WORLD.org.slug}`,
    as: "owner",
    headers: JSON_ACCEPT,
    status: 200,
    check: (r) => expect(r.headers["content-type"]).toMatch(/^text\/html/),
    tags: ["@start"],
  },
  {
    id: "A4",
    desc: "dashboard path on app.<short domain>",
    host: HOSTS.appProd,
    path: `/${WORLD.org.slug}`,
    as: "owner",
    headers: HTML,
    status: 200,
  },

  // P1 path-mode hosting on the app host
  {
    id: "P1",
    desc: "/a/<slug>",
    host: app,
    path: `/a/${pub}`,
    headers: HTML,
    status: 200,
    contains: PAGE.hostingChat,
    tags: ["@smoke", ...HOSTING],
  },
  {
    id: "P1",
    tags: HOSTING,
    desc: "/a/<slug>, Accept JSON: the page",
    host: app,
    path: `/a/${pub}`,
    headers: JSON_ACCEPT,
    status: 200,
    contains: PAGE.hostingChat,
  },
  {
    id: "P1",
    tags: HOSTING,
    desc: "/a/<slug>/search?q",
    host: app,
    path: `/a/${pub}/search?q=1`,
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },
  {
    id: "P1",
    tags: HOSTING,
    desc: "/a/<slug>/ trailing slash",
    host: app,
    path: `/a/${pub}/`,
    headers: HTML,
    status: 308,
    location: `/a/${pub}`,
  },

  // D1 custom domains (exact Domain.slug, port included)
  {
    id: "D1",
    desc: "custom domain /",
    host: publicDomain,
    path: "/",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingChat,
    tags: ["@smoke", ...HOSTING],
    // the hosting's metadata
    check: (r) => {
      expect(r.body).toContain("<title>E2E Docs | Agentset</title>");
      expect(r.body).toMatch(/<meta property="og:title" content="E2E Docs"/);
    },
  },
  {
    id: "D1",
    tags: HOSTING,
    desc: "custom domain /, Accept JSON: the page",
    host: publicDomain,
    path: "/",
    headers: JSON_ACCEPT,
    status: 200,
    contains: PAGE.hostingChat,
  },
  {
    id: "D1",
    tags: HOSTING,
    desc: "custom domain /search",
    host: publicDomain,
    path: "/search",
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },
  {
    id: "D1",
    tags: HOSTING,
    desc: "custom domain outside *.localhost",
    host: plainDomain,
    path: "/",
    headers: HTML,
    status: 200,
    contains: "E2E Plain",
  },
  {
    id: "D1",
    tags: HOSTING,
    desc: "www. stripped",
    host: `www.${publicDomain}`,
    path: "/",
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },
  {
    id: "D1",
    tags: HOSTING,
    desc: "host lowercased",
    host: publicDomain.toUpperCase(),
    path: "/",
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },
  {
    id: "D1",
    tags: HOSTING,
    desc: "WWW. stripped (lowercased first, R:SS §5.3a; kept before L3-01)",
    host: `WWW.${publicDomain}`,
    path: "/",
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },

  // X1–X6 hosting access
  {
    id: "X1",
    tags: HOSTING,
    desc: "unknown custom domain",
    host: unknownDomain,
    path: "/",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingNotFound,
    start: { status: 404 }, // M-3
  },
  {
    id: "X1",
    tags: HOSTING,
    desc: "unknown hosting slug",
    host: app,
    path: "/a/no-such-hosting",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingNotFound,
    start: { status: 404 }, // M-3
  },
  {
    id: "X2",
    tags: HOSTING,
    desc: "public /login → home",
    host: publicDomain,
    path: "/login",
    headers: HTML,
    status: 307,
    location: "/",
  },
  {
    id: "X2",
    tags: HOSTING,
    desc: "public path-mode /login → home",
    host: app,
    path: `/a/${pub}/login`,
    headers: HTML,
    status: 307,
    location: `/a/${pub}`,
  },
  {
    id: "X2",
    tags: HOSTING,
    desc: "protected /login with cookie → home",
    host: protectedDomain,
    path: "/login",
    as: "alice",
    headers: HTML,
    status: 307,
    location: "/",
  },
  {
    id: "X2",
    tags: HOSTING,
    desc: "public /login?x renders the page (query quirk)",
    host: publicDomain,
    path: "/login?x=1",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingLogin,
    // R:SS§5.3b
    start: { status: 307, location: "/", contains: undefined },
  },
  {
    id: "X3",
    tags: HOSTING,
    desc: "protected /login without cookie",
    host: protectedDomain,
    path: "/login",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingLogin,
    check: (r) => expect(r.body).toContain("<title>Login</title>"),
  },
  {
    id: "X3",
    tags: HOSTING,
    desc: "protected /login with an invalid session deletes the cookie",
    host: protectedDomain,
    path: "/login",
    as: "bad",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingLogin,
    check: deletesSessionCookie,
  },
  {
    id: "X3",
    tags: HOSTING,
    desc: "protected path-mode /login without cookie",
    host: app,
    path: `/a/${sec}/login`,
    headers: HTML,
    status: 200,
    contains: PAGE.hostingLogin,
  },
  {
    id: "X4",
    tags: HOSTING,
    desc: "protected without session",
    host: protectedDomain,
    path: "/",
    headers: HTML,
    status: 307,
    location: "/login",
  },
  {
    id: "X4",
    tags: HOSTING,
    desc: "protected with an invalid session deletes the cookie",
    host: protectedDomain,
    path: "/",
    as: "bad",
    headers: HTML,
    status: 307,
    location: "/login",
    check: deletesSessionCookie,
  },
  {
    id: "X4",
    tags: HOSTING,
    desc: "protected path-mode without session → app login",
    host: app,
    path: `/a/${sec}`,
    headers: HTML,
    status: 307,
    location: `/login?r=%2Fa%2F${sec}`,
  },
  {
    id: "X5",
    tags: HOSTING,
    desc: "protected, signed in, not allowed",
    host: protectedDomain,
    path: "/",
    as: "bob",
    headers: HTML,
    status: 200,
    contains: PAGE.notAllowed,
  },
  {
    id: "X6",
    tags: HOSTING,
    desc: "protected, allowed by email domain",
    host: protectedDomain,
    path: "/",
    as: "alice",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingChat,
  },
  {
    id: "X6",
    tags: HOSTING,
    desc: "protected, member of the namespace org",
    host: protectedDomain,
    path: "/",
    as: "owner",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingChat,
  },
  {
    id: "X6",
    tags: HOSTING,
    desc: "protected path mode, allowed",
    host: app,
    path: `/a/${sec}`,
    as: "alice",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingChat,
  },
  {
    id: "X6",
    tags: HOSTING,
    desc: "unknown hosting page",
    host: publicDomain,
    path: "/nope",
    headers: HTML,
    status: 404,
    contains: PAGE.notFound,
  },

  // BLK the internal hosting subtree is an unknown page of a hosting
  ...[
    [publicDomain, "/_hosting/x"],
    [publicDomain, "/_HOSTING/x"],
    [publicDomain, `/_hosting/d.${publicDomain}`],
    [app, `/a/${pub}/_hosting/x`],
    [app, `/a/${pub}/_hosting/s.${pub}`],
  ].map(([host, path]): Row => ({
    id: "BLK",
    desc: "internal hosting path below a hosting",
    host: host!,
    path: path!,
    tags: HOSTING,
    headers: HTML,
    status: 404,
    contains: PAGE.notFound,
  })),

  // API1/API2 public API mounts
  {
    id: "API1",
    desc: "api host /v1/*",
    host: api,
    path: "/v1/namespace",
    headers: { ...JSON_ACCEPT, ...bearer(WORLD.apiKey) },
    status: 200,
    contains: '"success":true',
    tags: ["@smoke"],
  },
  {
    id: "API1",
    desc: "api host /health",
    host: api,
    path: "/health",
    status: 200,
    contains: '"healthy"',
    tags: ["@start"],
  },
  {
    id: "API1",
    desc: "api host without key",
    host: api,
    path: "/v1/namespace",
    headers: JSON_ACCEPT,
    status: 401,
    contains: '"unauthorized"',
  },
  {
    id: "API2",
    desc: "app host /api/v1/*",
    host: app,
    path: "/api/v1/namespace",
    headers: bearer(WORLD.apiKey),
    status: 200,
    contains: '"success":true',
  },
  {
    id: "API2",
    desc: "custom domain /api/v1/*",
    host: publicDomain,
    path: "/api/v1/namespace",
    headers: bearer(WORLD.apiKey),
    status: 200,
    contains: '"success":true',
  },
  {
    id: "API2",
    desc: "api host /api/v1/* (double prefix)",
    host: api,
    path: "/api/v1/namespace",
    headers: bearer(WORLD.apiKey),
    status: 200,
    contains: '"success":true',
  },

  // AUTH1 better-auth on every host
  {
    id: "AUTH1",
    desc: "custom domain get-session, signed out",
    host: publicDomain,
    path: "/api/auth/get-session",
    status: 200,
    check: (r) => expect(r.body).toBe("null"),
    tags: ["@start"],
  },
  {
    id: "AUTH1",
    desc: "custom domain get-session, signed in",
    host: protectedDomain,
    path: "/api/auth/get-session",
    as: "alice",
    status: 200,
    contains: WORLD.alice.email,
    tags: ["@start"],
  },
];

test.describe("host matrix @hosting @auth", () => {
  const cookies = {} as Record<Principal, string>;

  test.beforeAll(async () => {
    cookies.owner = (
      await login(WORLD.owner.id, { activeOrganizationId: WORLD.org.id })
    ).header;
    cookies.alice = (await login(WORLD.alice.id)).header;
    cookies.bob = (await login(WORLD.bob.id)).header;
    cookies.bad = "__Secure-better-auth.session_token=not-a-session.invalid";
  });

  for (const entry of ROWS) {
    const title = `${entry.id} ${entry.host}${entry.path} — ${entry.desc}${entry.as ? ` (as ${entry.as})` : ""}`;
    test(title, { tag: entry.tags ?? [] }, async () => {
      const start = target === "start" ? entry.start : undefined;
      if (start && "skip" in start) test.skip(true, start.skip);
      const row: Row = { ...entry, ...start };
      const res = await hostRequest(row.host, row.path, {
        headers: {
          ...row.headers,
          ...(row.as && { cookie: cookies[row.as] }),
        },
      });
      const snippet = visibleText(res.body).slice(0, 300);
      expect(res.status, snippet).toBe(row.status);
      if (row.location !== undefined) {
        expect(res.headers.location).toBe(row.location);
      }
      if (row.contains !== undefined) {
        const found =
          typeof row.contains === "string"
            ? res.body.includes(row.contains)
            : row.contains.test(res.body);
        expect(found, `expected ${String(row.contains)} in: ${snippet}`).toBe(
          true,
        );
      }
      row.check?.(res);
    });
  }
});

test.describe("a value no hosting can have is not found at once @hosting", () => {
  const longHost = `${"a".repeat(250)}.example.com`;
  for (const [label, host, path] of [
    // Postgres rejects a NUL byte: a lookup would fail
    ["a NUL byte in the slug", app, "/a/%00x"],
    ["a 320-character slug", app, `/a/${"x".repeat(320)}`],
    ["a custom domain longer than a host name", longHost, "/"],
  ] as const) {
    test(label, { tag: ["@start"] }, async () => {
      const startedAt = Date.now();
      const res = await hostRequest(host, path, { headers: HTML });
      const elapsed = Date.now() - startedAt;

      expect(res.body).not.toMatch(/invalid byte sequence|encoding \\?"UTF8/i);
      if (target !== "start") return;
      expect(res.status, visibleText(res.body).slice(0, 300)).toBe(404); // M-3
      expect(res.body).toContain(PAGE.hostingNotFound);
      // no failed lookup retried for seconds before a 500
      expect(elapsed).toBeLessThan(2500);
    });
  }
});

test.describe("client navigation @hosting", () => {
  for (const [label, base, start] of [
    ["custom domain", `http://${publicDomain}`, ""],
    ["path mode", `http://${app}`, `/a/${pub}`],
  ] as const) {
    test(
      `N1 ${label}: chat ↔ search without a reload`,
      {
        tag: HOSTING,
      },
      async ({ page }) => {
        await page.goto(`${base}${start || "/"}`);
        await expect(
          page.getByRole("button", { name: "New Chat" }),
        ).toBeVisible();
        // hydrated: a click before that is a document navigation
        await settle(page);
        await page.evaluate(() => {
          (window as unknown as { __e2eMark: number }).__e2eMark = 42;
        });

        await page.getByRole("tab", { name: "Search" }).click();
        await expect(page).toHaveURL(`${base}${start}/search`);
        await page.getByRole("tab", { name: "Chat" }).click();
        await expect(page).toHaveURL(`${base}${start || "/"}`);
        await expect(
          page.getByRole("button", { name: "New Chat" }),
        ).toBeVisible();

        const mark = await page.evaluate(
          () => (window as unknown as { __e2eMark?: number }).__e2eMark,
        );
        expect(mark, "navigation reloaded the page").toBe(42);
      },
    );
  }

  for (const [label, url, text] of [
    ["unknown hosting", `http://${unknownDomain}/`, PAGE.hostingNotFound],
    ["unknown page", `http://${publicDomain}/nope`, PAGE.notFound],
  ] as const) {
    test(
      `N3 ${label}: the not-found page survives hydration`,
      {
        tag: HOSTING,
      },
      async ({ page, pageErrors }) => {
        await page.goto(url);
        await settle(page);
        await expect(page.getByText(text)).toBeVisible();
        expect(pageErrors).toEqual([]);
      },
    );
  }

  test("N2 dashboard sign-out lands on /login @auth", async ({
    page,
    loginAs,
  }) => {
    await loginAs(WORLD.owner.id, { activeOrganizationId: WORLD.org.id });
    await page.goto("/");
    await expect(page).toHaveURL(`/${WORLD.org.slug}`);
    await page.locator("button:has(> [data-slot=avatar])").click();
    await page.getByRole("menuitem", { name: "Log out" }).click();
    await expect(page).toHaveURL("/login");
    await expect(page.getByText(PAGE.dashboardLogin)).toBeVisible();
  });
});

/**
 * X7: a hosting update reaches the next request, on its custom domain and
 * its `/a/<slug>` path. Through the API, which expires the routing cache;
 * behind its back (SQL), the page still decides from the hosting as stored
 * (Next renders the domain login in place while the cached route says
 * public; Start reads no cache).
 */
test.describe("X7 hosting updates reach the next request @hosting", () => {
  const sessions = {} as Record<"alice" | "bob", string>;

  test.beforeAll(async () => {
    sessions.alice = (await login(WORLD.alice.id)).header;
    sessions.bob = (await login(WORLD.bob.id)).header;
  });

  const MODES = ["domain", "path"] as const;
  type Mode = (typeof MODES)[number];

  const setup = async (tenant: Tenant) => {
    const id = `x7${tenant.id}`;
    const slug = `x7-${tenant.id}`;
    const domain = `x7-${tenant.id}.localhost:${port}`;
    await createHosting(getPool(), {
      id,
      namespaceId: tenant.namespaceId,
      slug,
      title: `X7 ${tenant.id}`,
      domain,
    });

    const api = async (method: string, body?: object) => {
      const res = await hostRequest(
        app,
        `/api/v1/namespace/${tenant.namespaceId}/hosting`,
        {
          method,
          headers: {
            ...bearer(tenant.apiKey),
            ...(body && { "content-type": "application/json" }),
          },
          body: body && JSON.stringify(body),
        },
      );
      expect(res.status, res.body).toBe(200);
    };
    const sql = async (set: string, values: unknown[] = []) => {
      await getPool().query(`UPDATE "Hosting" SET ${set} WHERE "id" = $1`, [
        id,
        ...values,
      ]);
    };

    const visit = (mode: Mode, as?: keyof typeof sessions) =>
      hostRequest(
        mode === "domain" ? domain : app,
        mode === "domain" ? "/" : `/a/${slug}`,
        {
          headers: { ...HTML, ...(as && { cookie: sessions[as] }) },
        },
      );

    const expectPage = async (
      mode: Mode,
      as: keyof typeof sessions | undefined,
      page: "chat" | "login" | "not-allowed" | "gone",
    ) => {
      const res = await visit(mode, as);
      const at = `${mode}${as ? ` as ${as}` : ""}: ${visibleText(res.body).slice(0, 200)}`;
      if (page === "login") {
        expect(res.status, at).toBe(307);
        expect(res.headers.location, at).toBe(
          mode === "domain" ? "/login" : `/login?r=%2Fa%2F${slug}`,
        );
        return;
      }
      const [status, text] = {
        chat: [200, PAGE.hostingChat],
        "not-allowed": [200, PAGE.notAllowed],
        // M-3 on Start
        gone: [target === "start" ? 404 : 200, PAGE.hostingNotFound],
      }[page] as [number, string];
      expect(res.status, at).toBe(status);
      expect(res.body, at).toContain(text);
    };

    return { api, sql, expectPage };
  };

  for (const mode of MODES) {
    test(
      `X7 ${mode}: API updates of protected and the allowed lists`,
      {
        tag: HOSTING,
      },
      async ({ tenant }) => {
        const { api, expectPage } = await setup(tenant);
        // cached as public
        await expectPage(mode, undefined, "chat");

        await api("PATCH", { protected: true });
        await expectPage(mode, undefined, "login");
        await expectPage(mode, "alice", "not-allowed");

        await api("PATCH", { allowedEmailDomains: ["allowed.e2e.test"] });
        await expectPage(mode, "alice", "chat");
        await expectPage(mode, "bob", "not-allowed");

        await api("PATCH", {
          allowedEmailDomains: [],
          allowedEmails: [WORLD.bob.email],
        });
        await expectPage(mode, "alice", "not-allowed");
        await expectPage(mode, "bob", "chat");

        await api("PATCH", { protected: false });
        await expectPage(mode, undefined, "chat");

        await api("DELETE");
        await expectPage(mode, undefined, "gone");
      },
    );
  }

  test(
    "X7 pages decide from the hosting as stored, whatever the routing cache holds",
    {
      tag: HOSTING,
    },
    async ({ tenant }) => {
      const { sql, expectPage } = await setup(tenant);
      for (const mode of MODES) await expectPage(mode, undefined, "chat");

      await sql(`"protected" = true`);
      // the path redirects; the domain renders its login in place on Next,
      // since its /login redirects home while the cached route says public
      await expectPage("path", undefined, "login");
      if (target === "start") {
        await expectPage("domain", undefined, "login");
      } else {
        const res = await hostRequest(
          `x7-${tenant.id}.localhost:${port}`,
          "/",
          {
            headers: HTML,
          },
        );
        expect(res.status).toBe(200);
        expect(res.body).toContain(PAGE.hostingLogin);
        expect(res.body).not.toContain(PAGE.hostingChat);
      }

      for (const mode of MODES) {
        await expectPage(mode, "alice", "not-allowed");
      }

      await sql(`"allowedEmailDomains" = $2`, [["allowed.e2e.test"]]);
      for (const mode of MODES) await expectPage(mode, "alice", "chat");

      await sql(`"allowedEmailDomains" = '{}'`);
      for (const mode of MODES) {
        await expectPage(mode, "alice", "not-allowed");
      }
    },
  );
});
