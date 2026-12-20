/**
 * Hosting access freshness (L3-06) against real Postgres and Redis: an
 * update of a hosting's protected flag, allowed lists, slug or existence
 * reaches the next page request, on the Next proxy (routes from the Redis
 * cache) and on Start (decisions from a fresh read). Two module graphs
 * stand for two serverless instances: one serves, the other updates.
 */
import { NextRequest } from "next/server";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { createSeeder, getTestPool } from "@agentset/test-utils";
import { redisCommand } from "@agentset/test-utils/redis";

import type { ApiApp } from "../harness/api";
import { loadApiApp, resetState } from "../harness/api";

const DOMAIN = "docs.fresh.example.test";
const APP_HOST = "localhost:3000";
const SLUG = "fresh-docs";
const HOSTING = "freshhosting";
const NS = "freshns";
const COOKIE = "__Secure-better-auth.session_token";

/** Session cookie value → the user it resolves to; `dead`: no session. */
const USERS = {
  alice: { id: "freshalice", email: "alice@allowed.example.test" },
  bob: { id: "freshbob", email: "bob@other.example.test" },
  owner: { id: "freshowner", email: "owner@other.example.test" },
  dead: null,
};
type As = keyof typeof USERS;

// what better-auth's get-session answers for the request's cookie
const loadSessionForHost = (headers: Headers) => {
  const token = new RegExp(`${COOKIE}=([^;]+)`).exec(
    headers.get("cookie") ?? "",
  )?.[1];
  const user = USERS[token as As] ?? null;
  return Promise.resolve(
    user && { session: { id: `s-${user.id}`, host: null }, user },
  );
};

// TanStack Start's request (the Start page decisions)
const startRequest = { headers: new Headers() };
const setCookie = vi.fn();

const loadModules = async () => {
  vi.doMock("@/lib/auth", () => ({ loadSessionForHost }));
  vi.doMock("@/lib/start/auth", () => ({ loadSessionForHost }));
  vi.doMock("@tanstack/react-start/server", () => ({
    getRequestHeaders: () => startRequest.headers,
    setCookie,
  }));
  const { default: HostingMiddleware } =
    await import("@/lib/middleware/hosting");
  const { loadHostingPage } = await import("@/lib/start/hosting.server");
  const { updateHosting } =
    await import("@agentset/api/services/hosting/update");
  const { deleteHosting } =
    await import("@agentset/api/services/hosting/delete");
  const { redisCache } = await import("@agentset/api/cache/redis-cache");
  return {
    HostingMiddleware,
    loadHostingPage,
    updateHosting,
    deleteHosting,
    redisCache,
  };
};

type App = ApiApp<Awaited<ReturnType<typeof loadModules>>>;
type Mode = "domain" | "path";
type Outcome = "page" | "login" | "not-allowed" | "gone";

const headersFor = (host: string, as?: As) =>
  new Headers({ host, ...(as && { cookie: `${COOKIE}=${as}` }) });

/** What the Next proxy does with a request for the hosting's home page. */
const viaProxy = async (app: App, mode: Mode, as?: As): Promise<string> => {
  const url =
    mode === "domain" ? `http://${DOMAIN}/` : `http://${APP_HOST}/a/${SLUG}`;
  const req = new NextRequest(url, {
    headers: headersFor(new URL(url).host, as),
  });
  const res = await app.modules.HostingMiddleware(req, mode);

  const rewrite = res.headers.get("x-middleware-rewrite");
  if (rewrite) {
    const { pathname } = new URL(rewrite);
    if (pathname === "/hosting-not-found") return "gone";
    return pathname.endsWith("/not-allowed") ? "not-allowed" : "page";
  }
  const location = res.headers.get("location");
  return location && new URL(location).pathname === "/login"
    ? "login"
    : `${res.status} ${location}`;
};

/** What a Start hosting page decides for the same request. */
const viaStart = async (app: App, mode: Mode, as?: As): Promise<string> => {
  startRequest.headers = headersFor(mode === "domain" ? DOMAIN : APP_HOST, as);
  const page = await app.modules.loadHostingPage(
    mode === "domain" ? `d.${DOMAIN}` : `s.${SLUG}`,
  );
  return page.status === "ok"
    ? "page"
    : page.status === "not-found"
      ? "gone"
      : page.status;
};

const TARGETS = { next: viaProxy, start: viaStart };

for (const region of ["us", "eu"] as const) {
  describe(`hosting freshness (${region})`, () => {
    // `serving` answers requests; `updating` is another instance
    let serving: App;
    let updating: App;

    const update = (
      input: Parameters<App["modules"]["updateHosting"]>[0]["input"],
    ) => updating.modules.updateHosting({ namespaceId: NS, input });

    const expectOutcomes = async (cases: [Mode, As | undefined, Outcome][]) => {
      for (const [target, visit] of Object.entries(TARGETS)) {
        for (const [mode, as, outcome] of cases) {
          expect(
            await visit(serving, mode, as),
            `${target} ${mode}${as ? ` as ${as}` : ""}`,
          ).toBe(outcome);
        }
      }
    };

    beforeAll(async () => {
      updating = await loadApiApp(region, loadModules);
      serving = await loadApiApp(region, loadModules);
    });
    afterAll(async () => {
      await serving.dispose();
      await updating.dispose();
      vi.doUnmock("@/lib/auth");
      vi.doUnmock("@/lib/start/auth");
      vi.doUnmock("@tanstack/react-start/server");
    });

    beforeEach(async () => {
      await resetState();
      setCookie.mockClear();
      const seed = createSeeder();
      await seed.organization({ id: "freshorg", slug: "fresh-org" });
      for (const user of [USERS.alice, USERS.bob, USERS.owner]) {
        await seed.user(user);
      }
      await seed.member({
        organizationId: "freshorg",
        userId: USERS.owner.id,
        role: "owner",
      });
      await seed.namespace({
        id: NS,
        organizationId: "freshorg",
        name: "Docs",
        slug: "docs",
      });
      await seed.hosting({
        id: HOSTING,
        namespaceId: NS,
        slug: SLUG,
        protected: false,
      });
      await seed.domain({
        id: "freshdomain",
        hostingId: HOSTING,
        slug: DOMAIN,
      });

      // both routes cached as public
      await expectOutcomes([
        ["domain", undefined, "page"],
        ["path", undefined, "page"],
      ]);
    });

    it("protects and opens the hosting on the next request", async () => {
      await update({ protected: true });
      await expectOutcomes([
        ["domain", undefined, "login"],
        ["path", undefined, "login"],
        ["domain", "owner", "page"],
        ["domain", "alice", "not-allowed"],
      ]);

      await update({ protected: false });
      await expectOutcomes([
        ["domain", undefined, "page"],
        ["path", "alice", "page"],
      ]);
    });

    it("applies allowed list changes on the next request", async () => {
      await update({ protected: true });
      await expectOutcomes([["path", "alice", "not-allowed"]]);

      await update({ allowedEmailDomains: ["allowed.example.test"] });
      await expectOutcomes([
        ["domain", "alice", "page"],
        ["path", "alice", "page"],
        ["domain", "bob", "not-allowed"],
      ]);

      await update({
        allowedEmailDomains: [],
        allowedEmails: [USERS.bob.email],
      });
      await expectOutcomes([
        ["domain", "alice", "not-allowed"],
        ["path", "alice", "not-allowed"],
        ["domain", "bob", "page"],
      ]);
    });

    it("routes a new slug, and not the old one, on the next request", async () => {
      await update({ slug: "fresh-docs-2" });

      await expectOutcomes([["path", undefined, "gone"]]);
      expect(
        await serving.modules
          .loadHostingPage("s.fresh-docs-2")
          .then((page) => page.status),
      ).toBe("ok");
    });

    it("finds no hosting after a delete", async () => {
      await updating.modules.deleteHosting({ namespaceId: NS });

      await expectOutcomes([
        ["domain", undefined, "gone"],
        ["path", undefined, "gone"],
      ]);
    });

    it("never stores a route read before an update (race)", async () => {
      // a request reads the public hosting; the update lands before it
      // writes the route back, so the hosting's tag doesn't list it yet
      await redisCommand([
        "DEL",
        `hosting:domain:${DOMAIN}`,
        `tag:hosting:${HOSTING}`,
      ]);
      await serving.modules.redisCache.getOrSet({
        key: `hosting:domain:${DOMAIN}`,
        ttl: 3600,
        schema: {
          safeParse: (data: unknown) => ({ success: true, data }),
        } as never,
        load: async () => {
          await update({ protected: true });
          // the row as read before the update, in the cached shape
          return {
            id: HOSTING,
            slug: SLUG,
            protected: false,
            namespaceId: NS,
            allowedEmails: [],
            allowedEmailDomains: [],
          };
        },
      });

      await expectOutcomes([["domain", undefined, "login"]]);
    });

    it("decides from the hosting as stored, whatever the cache holds", async () => {
      // changed behind the app's back: the cached routes say public
      await getTestPool().query(
        `UPDATE "Hosting" SET "protected" = true WHERE "id" = $1`,
        [HOSTING],
      );

      expect(await viaProxy(serving, "domain")).toBe("page");
      for (const mode of ["domain", "path"] as const) {
        expect(await viaStart(serving, mode)).toBe("login");
        expect(await viaStart(serving, mode, "alice")).toBe("not-allowed");
        expect(await viaStart(serving, mode, "owner")).toBe("page");
      }
    });

    it("deletes a dead session cookie on Start, and only that", async () => {
      await update({ protected: true });

      expect(await viaStart(serving, "domain", "dead")).toBe("login");
      expect(
        setCookie.mock.calls.map(([name]) => name as string).sort(),
      ).toEqual([
        "__Secure-better-auth-session_token",
        "__Secure-better-auth.session_token",
        "better-auth-session_token",
        "better-auth.session_token",
      ]);
      expect(setCookie).toHaveBeenCalledWith(
        COOKIE,
        "",
        expect.objectContaining({ maxAge: 0, path: "/", secure: true }),
      );

      setCookie.mockClear();
      expect(await viaStart(serving, "domain")).toBe("login");
      expect(await viaStart(serving, "domain", "alice")).toBe("not-allowed");
      expect(setCookie).not.toHaveBeenCalled();
    });

    it("names the slug for the login redirect on /a/<slug> only", async () => {
      await update({ protected: true });

      startRequest.headers = headersFor(DOMAIN);
      expect(await serving.modules.loadHostingPage(`d.${DOMAIN}`)).toEqual({
        status: "login",
        slug: null,
      });
      startRequest.headers = headersFor(APP_HOST);
      expect(await serving.modules.loadHostingPage(`s.${SLUG}`)).toEqual({
        status: "login",
        slug: SLUG,
      });
    });

    it("answers not-found for a site param that names another host", async () => {
      startRequest.headers = headersFor("evil.example.test");
      expect(
        (await serving.modules.loadHostingPage(`d.${DOMAIN}`)).status,
      ).toBe("not-found");
      expect((await serving.modules.loadHostingPage(`s.${SLUG}`)).status).toBe(
        "not-found",
      );
    });
  });
}
