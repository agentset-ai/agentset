/**
 * Host matrix H1–N2 (R:NAS §3.8): how each host + path + session is routed,
 * recorded on the current Next proxy. HTTP rows use a raw request with a
 * `Host` header; N1/N2 drive the browser. Replayed on Start from L3-04
 * (E2E_TARGET=start); expected changes there are F-3/M-1/M-12 only.
 */
import type { RawResponse } from "../support/http";
import { login } from "../support/auth";
import { HOSTS } from "../support/config";
import { region } from "../support/env";
import { expect, test } from "../support/fixtures";
import { bearer, hostRequest, HTML, JSON_ACCEPT } from "../support/http";
import { WORLD } from "../support/world";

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
}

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
    tags: ["@smoke"],
  },
  {
    id: "P1",
    desc: "/a/<slug>/search?q",
    host: app,
    path: `/a/${pub}/search?q=1`,
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },
  {
    id: "P1",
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
    tags: ["@smoke"],
  },
  {
    id: "D1",
    desc: "custom domain /search",
    host: publicDomain,
    path: "/search",
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },
  {
    id: "D1",
    desc: "custom domain outside *.localhost",
    host: plainDomain,
    path: "/",
    headers: HTML,
    status: 200,
    contains: "E2E Plain",
  },
  {
    id: "D1",
    desc: "www. stripped",
    host: `www.${publicDomain}`,
    path: "/",
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },
  {
    id: "D1",
    desc: "host lowercased",
    host: publicDomain.toUpperCase(),
    path: "/",
    headers: HTML,
    status: 200,
    contains: "E2E Docs",
  },
  {
    id: "D1",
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
    desc: "unknown custom domain",
    host: unknownDomain,
    path: "/",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingNotFound,
  },
  {
    id: "X1",
    desc: "unknown hosting slug",
    host: app,
    path: "/a/no-such-hosting",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingNotFound,
  },
  {
    id: "X2",
    desc: "public /login → home",
    host: publicDomain,
    path: "/login",
    headers: HTML,
    status: 307,
    location: "/",
  },
  {
    id: "X2",
    desc: "public path-mode /login → home",
    host: app,
    path: `/a/${pub}/login`,
    headers: HTML,
    status: 307,
    location: `/a/${pub}`,
  },
  {
    id: "X2",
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
    desc: "public /login?x renders the page (query quirk)",
    host: publicDomain,
    path: "/login?x=1",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingLogin,
  },
  {
    id: "X3",
    desc: "protected /login without cookie",
    host: protectedDomain,
    path: "/login",
    headers: HTML,
    status: 200,
    contains: PAGE.hostingLogin,
  },
  {
    id: "X3",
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
    desc: "protected path-mode /login without cookie",
    host: app,
    path: `/a/${sec}/login`,
    headers: HTML,
    status: 200,
    contains: PAGE.hostingLogin,
  },
  {
    id: "X4",
    desc: "protected without session",
    host: protectedDomain,
    path: "/",
    headers: HTML,
    status: 307,
    location: "/login",
  },
  {
    id: "X4",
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
    desc: "protected path-mode without session → app login",
    host: app,
    path: `/a/${sec}`,
    headers: HTML,
    status: 307,
    location: `/login?r=%2Fa%2F${sec}`,
  },
  {
    id: "X5",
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
    desc: "unknown hosting page",
    host: publicDomain,
    path: "/nope",
    headers: HTML,
    status: 404,
    contains: PAGE.notFound,
  },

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
  },
  {
    id: "AUTH1",
    desc: "custom domain get-session, signed in",
    host: protectedDomain,
    path: "/api/auth/get-session",
    as: "alice",
    status: 200,
    contains: WORLD.alice.email,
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

  for (const row of ROWS) {
    const title = `${row.id} ${row.host}${row.path} — ${row.desc}${row.as ? ` (as ${row.as})` : ""}`;
    test(title, { tag: row.tags ?? [] }, async () => {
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

test.describe("client navigation @hosting", () => {
  for (const [label, base, start] of [
    ["custom domain", `http://${publicDomain}`, ""],
    ["path mode", `http://${app}`, `/a/${pub}`],
  ] as const) {
    test(`N1 ${label}: chat ↔ search without a reload`, async ({ page }) => {
      await page.goto(`${base}${start || "/"}`);
      await expect(
        page.getByRole("button", { name: "New Chat" }),
      ).toBeVisible();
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
    });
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
