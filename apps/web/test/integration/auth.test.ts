/**
 * better-auth on the Drizzle adapter and Postgres (L4-09): the app's auth
 * (lib/auth.ts) through its route, per host, as each region deploys it. The
 * host-bound session flows of test/session-host-binding.test.ts on stored
 * rows, then the sign-in methods, organization hooks (slug rules included)
 * and admin plugin.
 */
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
import { resendSink, vercelFunctionsFake } from "@agentset/test-utils/fakes";

import type { ApiApp } from "../harness/api";
import { loadApiApp, resetState } from "../harness/api";
import { callRoute } from "../helpers/start-route";

const COOKIE = "__Secure-better-auth.session_token";
const EMAIL = "visitor@auth.example.test";
const HOSTING_HOST = "docs.auth.example.test";
const OTHER_HOST = "other.auth.example.test";

// an email's template props (rendering would need React's dev runtime here)
const template = (props: object) => ({ props });

const loadModules = async () => {
  vi.doMock("@agentset/emails", async (importOriginal) => ({
    ...(await importOriginal<object>()),
    LoginEmail: template,
    OTPEmail: template,
    InviteUserEmail: template,
    WelcomeEmail: template,
  }));
  const lib = await import("@/lib/auth");
  const { Route } = await import("@/routes/api/auth/$");
  const { APP_HOSTNAME } = await import("@/lib/constants");
  const { getHostSession } = await import("@/lib/host-session");
  const { hostingAuth } = await import("@/lib/api/hosting-auth");
  const { pool } = await import("@agentset/db/client");
  return {
    lib,
    Route,
    appHost: APP_HOSTNAME,
    getHostSession,
    hostingAuth,
    pool,
  };
};

type App = ApiApp<Awaited<ReturnType<typeof loadModules>>>;

interface SessionRow {
  id: string;
  userId: string;
  host: string | null;
  activeOrganizationId: string | null;
  token: string;
}

const query = async <T extends object>(text: string, values: unknown[] = []) =>
  (await getTestPool().query<T & Record<string, unknown>>(text, values)).rows;

const sessions = () =>
  query<SessionRow>(
    `SELECT id, "userId", host, "activeOrganizationId", token
     FROM session ORDER BY "createdAt", id`,
  );

const userByEmail = async (email: string) =>
  (
    await query<{
      id: string;
      name: string;
      emailVerified: boolean;
      referrerDomain: string | null;
      role: string | null;
      banned: boolean | null;
    }>(
      `SELECT id, name, "emailVerified", "referrerDomain", role, banned
       FROM "user" WHERE email = $1`,
      [email],
    )
  )[0];

const membershipsOf = (userId: string) =>
  query<{ organizationId: string; role: string; name: string }>(
    `SELECT m."organizationId", m.role, o.name
     FROM member m JOIN organization o ON o.id = m."organizationId"
     WHERE m."userId" = $1 ORDER BY o."createdAt", o.id`,
    [userId],
  );

const apiKeysOf = (organizationId: string) =>
  query<{ label: string; scope: string; key: string }>(
    `SELECT label, scope, key FROM "OrganizationApiKey"
     WHERE "organizationId" = $1`,
    [organizationId],
  );

/** Emails sent to `email` with this subject, oldest first. */
const emailsTo = (email: string, subject: string) =>
  resendSink.emails.filter(
    (sent) => sent.to === email && sent.subject === subject,
  ) as { react: { props: Record<string, string> } }[];

const sessionCookie = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((value) => value.split(";")[0]!)
    .find((value) => value.startsWith(`${COOKIE}=`));

// a client address per request: better-auth rate limits by address and path
let requests = 0;
const clientIp = () => {
  requests += 1;
  return `10.${(requests >> 16) & 255}.${(requests >> 8) & 255}.${requests & 255}`;
};

/** Whether the response deletes the session cookie. */
const deletesCookie = (res: Response) =>
  res.headers
    .getSetCookie()
    .some(
      (value) => value.startsWith(`${COOKIE}=;`) && /max-age=0/i.test(value),
    );

for (const region of ["us", "eu"] as const) {
  describe(`better-auth on Postgres (${region})`, () => {
    let app: App;
    let appHost: string;

    beforeAll(async () => {
      app = await loadApiApp(region, loadModules);
      appHost = app.modules.appHost;
    });
    afterAll(() => app.dispose());
    beforeEach(() => resetState());

    const call = async (
      host: string,
      path: string,
      {
        method = "GET",
        cookie,
        body,
      }: { method?: "GET" | "POST"; cookie?: string; body?: object } = {},
    ) => {
      const origin = app.modules.lib.getAuthBaseUrl(host);
      const res = await callRoute(
        app.modules.Route,
        new Request(`${origin}/api/auth${path}`, {
          method,
          headers: {
            host,
            origin,
            "x-forwarded-for": clientIp(),
            ...(cookie ? { cookie } : {}),
            ...(body ? { "content-type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        }),
      );
      await vercelFunctionsFake.drain();
      return res;
    };

    const getSession = async (host: string, cookie: string) => {
      const res = await call(host, "/get-session", { cookie });
      expect(res.status).toBe(200);
      return (await res.json()) as {
        session: { host: string | null; activeOrganizationId: string | null };
        user: { email: string };
      } | null;
    };

    // email code sign-in (signs up a new email, with `name` if given), every
    // host's method
    const signIn = async (host: string, email = EMAIL, name?: string) => {
      const sent = await call(host, "/email-otp/send-verification-otp", {
        method: "POST",
        body: { email, type: "sign-in" },
      });
      expect(sent.status).toBe(200);
      const { code } = emailsTo(email, "Your Agentset login code").at(-1)!.react
        .props;

      const res = await call(host, "/sign-in/email-otp", {
        method: "POST",
        body: { email, otp: code, name },
      });
      expect(res.status).toBe(200);
      const cookie = sessionCookie(res);
      expect(cookie).toBeDefined();
      return cookie!;
    };

    describe("a session created on a custom domain", () => {
      it("is stored with its host and works for get-session there", async () => {
        const cookie = await signIn(HOSTING_HOST);

        const [row, ...rest] = await sessions();
        expect(rest).toEqual([]);
        expect(row!.host).toBe(HOSTING_HOST);

        const session = await getSession(HOSTING_HOST, cookie);
        expect(session?.user.email).toBe(EMAIL);
        expect(session?.session.host).toBe(HOSTING_HOST);
      });

      it("gets no session from get-session on other hosts", async () => {
        const cookie = await signIn(HOSTING_HOST);

        for (const host of [appHost, OTHER_HOST]) {
          expect(await getSession(host, cookie)).toBeNull();
        }
        expect(await sessions()).toHaveLength(1);
      });

      it("is refused by list-sessions on every host", async () => {
        const cookie = await signIn(HOSTING_HOST);

        for (const host of [appHost, OTHER_HOST, HOSTING_HOST]) {
          const res = await call(host, "/list-sessions", { cookie });
          expect(res.status).toBe(401);
        }
      });

      it("is refused by account and organization endpoints", async () => {
        const cookie = await signIn(HOSTING_HOST);

        for (const host of [appHost, HOSTING_HOST]) {
          const update = await call(host, "/update-user", {
            method: "POST",
            cookie,
            body: { name: "Changed" },
          });
          expect(update.status).toBe(401);

          const orgs = await call(host, "/organization/list", { cookie });
          expect(orgs.status).toBe(401);

          const revoke = await call(host, "/revoke-sessions", {
            method: "POST",
            cookie,
          });
          expect(revoke.status).toBe(401);
        }
        expect((await userByEmail(EMAIL))!.name).not.toBe("Changed");
        expect(await sessions()).toHaveLength(1);
      });

      it("signs out on its own host only", async () => {
        const cookie = await signIn(HOSTING_HOST);

        await call(appHost, "/sign-out", { method: "POST", cookie });
        expect(await sessions()).toHaveLength(1);

        const res = await call(HOSTING_HOST, "/sign-out", {
          method: "POST",
          cookie,
        });
        expect(res.status).toBe(200);
        expect(await sessions()).toEqual([]);
      });

      it("gets no session on the app host whatever the cookie header", async () => {
        const cookie = await signIn(HOSTING_HOST);

        for (const header of [
          `a=1; ${cookie}`,
          `${cookie}; a=1`,
          `junk; ${cookie}`,
          `${cookie}; ${cookie}`,
          cookie.replace("=", " = "),
        ]) {
          expect(await getSession(appHost, header)).toBeNull();
        }
      });

      it("resolves through the app-side helpers for its own host only", async () => {
        const cookie = await signIn(HOSTING_HOST);
        const { lib, getHostSession } = app.modules;
        const headers = (host: string) => new Headers({ host, cookie });

        for (const host of [appHost, HOSTING_HOST, OTHER_HOST]) {
          expect(await lib.getAppSession(headers(host))).toBeNull();
        }

        const own = await lib.getSessionForHost(
          headers(HOSTING_HOST),
          HOSTING_HOST,
        );
        expect(own?.user.email).toBe(EMAIL);
        for (const host of [appHost, OTHER_HOST, null]) {
          expect(
            await lib.getSessionForHost(headers(HOSTING_HOST), host),
          ).toBeNull();
        }

        const resolved = await getHostSession(
          lib.loadSessionForHost,
          headers(HOSTING_HOST),
          HOSTING_HOST,
        );
        expect(resolved).toMatchObject({
          state: "signed-in",
          session: { session: { host: HOSTING_HOST }, user: { email: EMAIL } },
        });
        for (const host of [appHost, OTHER_HOST]) {
          expect(
            await getHostSession(lib.loadSessionForHost, headers(host), host),
          ).toEqual({ state: "signed-out" });
        }
      });

      it("opens the protected hosting served on its host only", async () => {
        const cookie = await signIn(HOSTING_HOST);
        const { lib, hostingAuth } = app.modules;
        const hosting = (domain: string | null) => ({
          protected: true,
          allowedEmails: [EMAIL],
          allowedEmailDomains: [],
          namespace: { id: "ns_1" },
          domain: domain ? { slug: domain } : null,
        });
        const request = (host: string) =>
          new Request(`https://${host}/api/hosting-chat?namespaceId=ns_1`, {
            method: "POST",
            headers: { host, cookie },
          });

        await expect(
          hostingAuth(
            request(HOSTING_HOST),
            hosting(HOSTING_HOST),
            lib.getSessionForHost,
          ),
        ).resolves.toBe(true);
        for (const [host, domain] of [
          [HOSTING_HOST, OTHER_HOST],
          [HOSTING_HOST, null],
          [appHost, HOSTING_HOST],
        ] as const) {
          await expect(
            hostingAuth(request(host), hosting(domain), lib.getSessionForHost),
          ).rejects.toMatchObject({ code: "unauthorized" });
        }
      });
    });

    describe("a session created on the app host", () => {
      it("is stored with its host and works on every host", async () => {
        const cookie = await signIn(appHost);

        expect((await sessions())[0]!.host).toBe(appHost);
        for (const host of [appHost, HOSTING_HOST, OTHER_HOST]) {
          expect((await getSession(host, cookie))?.user.email).toBe(EMAIL);
        }
        const headers = new Headers({ host: appHost, cookie });
        const { lib } = app.modules;
        expect((await lib.getAppSession(headers))?.user.email).toBe(EMAIL);
        expect(
          (await lib.getSessionForHost(headers, HOSTING_HOST))?.user.email,
        ).toBe(EMAIL);
      });

      it("keeps working with session and account endpoints", async () => {
        const cookie = await signIn(appHost);

        const list = await call(appHost, "/list-sessions", { cookie });
        expect(list.status).toBe(200);
        expect(await list.json()).toHaveLength(1);

        const update = await call(appHost, "/update-user", {
          method: "POST",
          cookie,
          body: { name: "Changed" },
        });
        expect(update.status).toBe(200);
        expect((await userByEmail(EMAIL))!.name).toBe("Changed");
      });

      it("can't change its host", async () => {
        const cookie = await signIn(appHost);

        const res = await call(appHost, "/update-session", {
          method: "POST",
          cookie,
          body: { host: HOSTING_HOST },
        });
        expect(res.status).toBe(400);

        const { internalAdapter } = await app.modules.lib.auth.$context;
        const [row] = await sessions();
        expect(
          await internalAdapter.updateSession(row!.token, {
            host: HOSTING_HOST,
          }),
        ).toBeNull();
        expect((await sessions())[0]!.host).toBe(appHost);
      });

      it("is deleted by revoke-sessions with the user's other sessions", async () => {
        const cookie = await signIn(appHost);
        await signIn(HOSTING_HOST);
        expect(await sessions()).toHaveLength(2);

        const res = await call(appHost, "/revoke-sessions", {
          method: "POST",
          cookie,
        });
        expect(res.status).toBe(200);
        expect(await sessions()).toEqual([]);
      });
    });

    it("keeps a session from before hosts were recorded working everywhere", async () => {
      const cookie = await signIn(HOSTING_HOST);
      await getTestPool().query(`UPDATE session SET host = NULL`);

      for (const host of [appHost, HOSTING_HOST, OTHER_HOST]) {
        expect((await getSession(host, cookie))?.user.email).toBe(EMAIL);
      }
      const list = await call(appHost, "/list-sessions", { cookie });
      expect(list.status).toBe(200);
    });

    describe("cookies of sessions that are gone", () => {
      it("get no session and are deleted when expired or removed", async () => {
        const cookie = await signIn(appHost);
        await getTestPool().query(
          `UPDATE session SET "expiresAt" = now() - interval '1 minute'`,
        );

        const expired = await call(appHost, "/get-session", { cookie });
        expect(await expired.json()).toBeNull();
        expect(deletesCookie(expired)).toBe(true);

        const other = await signIn(appHost);
        await getTestPool().query(`DELETE FROM session`);
        const removed = await call(appHost, "/get-session", {
          cookie: other,
        });
        expect(await removed.json()).toBeNull();
        expect(deletesCookie(removed)).toBe(true);
      });

      it("make the host session lookup unknown when the database fails", async () => {
        const cookie = await signIn(HOSTING_HOST);
        const { lib, getHostSession, pool } = app.modules;
        const spy = vi
          .spyOn(pool, "query")
          .mockRejectedValue(new Error("database unavailable"));
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        try {
          await expect(
            lib.loadSessionForHost(new Headers({ cookie }), HOSTING_HOST),
          ).rejects.toThrow();
          expect(
            await getHostSession(
              lib.loadSessionForHost,
              new Headers({ host: HOSTING_HOST, cookie }),
              HOSTING_HOST,
            ),
          ).toEqual({ state: "unknown" });
        } finally {
          spy.mockRestore();
          vi.restoreAllMocks();
        }
        expect((await getSession(HOSTING_HOST, cookie))?.user.email).toBe(
          EMAIL,
        );
      });
    });

    describe("signing up", () => {
      it("creates the user, a first organization with its API key, and an active session", async () => {
        const cookie = await signIn(appHost);

        const user = (await userByEmail(EMAIL))!;
        expect(user).toMatchObject({
          emailVerified: true,
          referrerDomain: null,
        });
        const [membership, ...others] = await membershipsOf(user.id);
        expect(others).toEqual([]);
        expect(membership).toMatchObject({
          role: "owner",
          name: "First Organization",
        });
        const keys = await apiKeysOf(membership!.organizationId);
        expect(keys).toEqual([
          expect.objectContaining({ label: "Default API Key", scope: "all" }),
        ]);

        expect((await sessions())[0]).toMatchObject({
          userId: user.id,
          activeOrganizationId: membership!.organizationId,
        });
        expect(
          (await getSession(appHost, cookie))?.session.activeOrganizationId,
        ).toBe(membership!.organizationId);
        expect(emailsTo(EMAIL, "Welcome to Agentset")).toHaveLength(1);
      });

      it("records the custom domain and sends no welcome email there", async () => {
        await signIn(HOSTING_HOST);

        const user = (await userByEmail(EMAIL))!;
        expect(user.referrerDomain).toBe(HOSTING_HOST);
        expect(await membershipsOf(user.id)).toHaveLength(1);
        expect(emailsTo(EMAIL, "Welcome to Agentset")).toEqual([]);
      });

      it("signs an existing user in to their newest organization", async () => {
        const seed = createSeeder();
        const user = await seed.user({ email: EMAIL });
        await seed.organization({
          id: "authold",
          createdAt: new Date(2024, 0, 1),
        });
        await seed.organization({
          id: "authnew",
          createdAt: new Date(2025, 0, 1),
        });
        await seed.organization({
          id: "authother",
          createdAt: new Date(2026, 0, 1),
        });
        for (const organizationId of ["authold", "authnew"]) {
          await seed.member({ userId: user.id, organizationId });
        }

        await signIn(appHost);

        expect(await query(`SELECT id FROM "user"`)).toHaveLength(1);
        expect((await sessions())[0]!.activeOrganizationId).toBe("authnew");
        expect(emailsTo(EMAIL, "Welcome to Agentset")).toEqual([]);
      });

      it("refuses a wrong code and creates nothing", async () => {
        await call(appHost, "/email-otp/send-verification-otp", {
          method: "POST",
          body: { email: EMAIL, type: "sign-in" },
        });
        const { code } = emailsTo(EMAIL, "Your Agentset login code")[0]!.react
          .props;

        const res = await call(appHost, "/sign-in/email-otp", {
          method: "POST",
          body: { email: EMAIL, otp: code === "000000" ? "111111" : "000000" },
        });
        expect(res.status).toBe(400);
        expect(await userByEmail(EMAIL)).toBeUndefined();
        expect(await sessions()).toEqual([]);
      });
    });

    describe("magic links", () => {
      it("sign in on the app host", async () => {
        const sent = await call(appHost, "/sign-in/magic-link", {
          method: "POST",
          body: { email: EMAIL, callbackURL: "/" },
        });
        expect(sent.status).toBe(200);
        const [email] = emailsTo(EMAIL, "Your Agentset login link");
        const link = new URL(email!.react.props.loginLink!);
        expect(link.host).toBe(appHost);

        const res = await call(
          appHost,
          `${link.pathname.replace("/api/auth", "")}${link.search}`,
        );
        expect(res.status).toBe(302);
        expect(sessionCookie(res)).toBeDefined();
        expect(await sessions()).toMatchObject([{ host: appHost }]);
        expect(await userByEmail(EMAIL)).toBeDefined();
      });

      it("are refused on custom domains, with nothing stored or sent", async () => {
        const res = await call(HOSTING_HOST, "/sign-in/magic-link", {
          method: "POST",
          body: { email: EMAIL, callbackURL: "/" },
        });
        expect(res.status).toBe(403);
        expect(await query(`SELECT id FROM verification`)).toEqual([]);
        expect(resendSink.emails).toEqual([]);
      });
    });

    describe("organizations", () => {
      it("are created with an API key and a member for the creator", async () => {
        const cookie = await signIn(appHost);
        const user = (await userByEmail(EMAIL))!;

        const res = await call(appHost, "/organization/create", {
          method: "POST",
          cookie,
          body: { name: "Docs Team", slug: "docs-team" },
        });
        expect(res.status).toBe(200);
        const { id } = (await res.json()) as { id: string };

        expect(await membershipsOf(user.id)).toEqual([
          expect.objectContaining({ name: "First Organization" }),
          { organizationId: id, role: "owner", name: "Docs Team" },
        ]);
        expect(await apiKeysOf(id)).toEqual([
          expect.objectContaining({ label: "Default API Key", scope: "all" }),
        ]);
      });

      it("let an invited user accept and join", async () => {
        const ownerCookie = await signIn(appHost, "owner@auth.example.test");
        const owner = (await userByEmail("owner@auth.example.test"))!;
        const { organizationId } = (await membershipsOf(owner.id))[0]!;

        const invite = await call(appHost, "/organization/invite-member", {
          method: "POST",
          cookie: ownerCookie,
          body: { email: EMAIL, role: "member", organizationId },
        });
        expect(invite.status).toBe(200);
        const { id: invitationId } = (
          await query<{ id: string }>(
            `SELECT id FROM invitation WHERE email = $1 AND status = 'pending'`,
            [EMAIL],
          )
        )[0]!;
        const [email] = emailsTo(
          EMAIL,
          "You've been invited to join an organization on Agentset.ai",
        );
        expect(email!.react.props.url).toMatch(
          new RegExp(`/invitation/${invitationId}$`),
        );

        const cookie = await signIn(appHost);
        const accept = await call(appHost, "/organization/accept-invitation", {
          method: "POST",
          cookie,
          body: { invitationId },
        });
        expect(accept.status).toBe(200);

        const invitee = (await userByEmail(EMAIL))!;
        // the owner's organization is the older one
        expect(await membershipsOf(invitee.id)).toEqual([
          { organizationId, role: "member", name: "First Organization" },
          expect.objectContaining({ role: "owner" }),
        ]);
        expect(
          await query(`SELECT status FROM invitation WHERE id = $1`, [
            invitationId,
          ]),
        ).toEqual([{ status: "accepted" }]);
      });

      it("leave deletion to the app", async () => {
        const cookie = await signIn(appHost);
        const user = (await userByEmail(EMAIL))!;
        const { organizationId } = (await membershipsOf(user.id))[0]!;

        const res = await call(appHost, "/organization/delete", {
          method: "POST",
          cookie,
          body: { organizationId },
        });
        expect(res.status).toBe(404);
        expect(await res.json()).toMatchObject({
          code: "ORGANIZATION_DELETION_DISABLED",
        });
        expect(
          await query(`SELECT id FROM organization WHERE id = $1`, [
            organizationId,
          ]),
        ).toEqual([{ id: organizationId }]);
      });
    });

    describe("organization slugs", () => {
      const RESERVED = "ORGANIZATION_SLUG_RESERVED";
      const INVALID = "ORGANIZATION_SLUG_INVALID";

      const post = (path: string, cookie: string, body: object) =>
        call(appHost, path, { method: "POST", cookie, body });

      const organizationRow = async (id: string) =>
        (
          await query<{ name: string; slug: string }>(
            `SELECT name, slug FROM organization WHERE id = $1`,
            [id],
          )
        )[0];

      it("of new users' first organizations keep the format", async () => {
        await signIn(appHost);
        await signIn(appHost, "named@auth.example.test", "Zoë O'Brien");
        await signIn(appHost, "unlatin@auth.example.test", "李小龍");

        const slugs = await query<{ email: string; slug: string }>(
          `SELECT u.email, o.slug FROM "user" u
           JOIN member m ON m."userId" = u.id
           JOIN organization o ON o.id = m."organizationId"
           ORDER BY u.email`,
        );
        expect(slugs).toEqual([
          {
            email: "named@auth.example.test",
            slug: expect.stringMatching(/^zoe-obrien-[a-z0-9]{9}$/),
          },
          {
            email: "unlatin@auth.example.test",
            slug: expect.stringMatching(/^org-[a-z0-9]{9}$/),
          },
          { email: EMAIL, slug: expect.stringMatching(/^org-[a-z0-9]{9}$/) },
        ]);
      });

      it("that are reserved or malformed are refused on create", async () => {
        const cookie = await signIn(appHost);

        for (const [slug, code] of [
          ["assets", RESERVED],
          ["Login", RESERVED],
          ["Acme", INVALID],
          ["acme_team", INVALID],
          ["-acme", INVALID],
          ["acme--team", INVALID],
        ] as const) {
          const res = await post("/organization/create", cookie, {
            name: "Refused",
            slug,
          });
          expect(res.status, slug).toBe(400);
          expect(await res.json(), slug).toMatchObject({ code });

          const check = await post("/organization/check-slug", cookie, {
            slug,
          });
          expect(check.status, slug).toBe(400);
          expect(await check.json(), slug).toMatchObject({ code });
        }
        expect(await query(`SELECT id FROM organization`)).toHaveLength(1);
      });

      it("that are reserved or malformed are refused on rename", async () => {
        const cookie = await signIn(appHost);
        const created = await post("/organization/create", cookie, {
          name: "Docs Team",
          slug: "docs-team",
        });
        const { id } = (await created.json()) as { id: string };

        for (const [slug, code] of [
          ["profile", RESERVED],
          ["API", RESERVED],
          ["Docs-Team", INVALID],
          ["docs_team", INVALID],
          ["docs-team-", INVALID],
        ] as const) {
          const res = await post("/organization/update", cookie, {
            organizationId: id,
            data: { name: "Renamed", slug },
          });
          expect(res.status, slug).toBe(400);
          expect(await res.json(), slug).toMatchObject({ code });
        }
        expect(await organizationRow(id)).toEqual({
          name: "Docs Team",
          slug: "docs-team",
        });

        const renamed = await post("/organization/update", cookie, {
          organizationId: id,
          data: { slug: "docs-team-2" },
        });
        expect(renamed.status).toBe(200);
        expect((await organizationRow(id))?.slug).toBe("docs-team-2");
      });

      it("an organization has stay through updates, even reserved or malformed", async () => {
        const cookie = await signIn(appHost);
        const user = (await userByEmail(EMAIL))!;
        const id = (await membershipsOf(user.id))[0]!.organizationId;

        for (const [slug, code] of [
          // a first organization's, from before the format was enforced
          ["org-V1stGX_8z", INVALID],
          ["assets", RESERVED],
        ] as const) {
          await getTestPool().query(
            `UPDATE organization SET slug = $1 WHERE id = $2`,
            [slug, id],
          );

          // the settings form sends the slug it has with the name
          const withSlug = await post("/organization/update", cookie, {
            organizationId: id,
            data: { name: "Kept", slug },
          });
          expect(withSlug.status, slug).toBe(200);
          expect(await organizationRow(id)).toEqual({ name: "Kept", slug });

          const nameOnly = await post("/organization/update", cookie, {
            organizationId: id,
            data: { name: "Name only" },
          });
          expect(nameOnly.status, slug).toBe(200);
          expect(await organizationRow(id)).toEqual({
            name: "Name only",
            slug,
          });

          // another case of the one it has is a new slug
          const otherCase = await post("/organization/update", cookie, {
            organizationId: id,
            data: { slug: slug.toUpperCase() },
          });
          expect(otherCase.status, slug).toBe(400);
          expect(await otherCase.json(), slug).toMatchObject({ code });
          expect((await organizationRow(id))?.slug).toBe(slug);
        }
      });
    });

    describe("the admin plugin", () => {
      it("lets admins list and ban users, and nobody else", async () => {
        const cookie = await signIn(appHost);
        const target = await signIn(appHost, "target@auth.example.test");
        const targetUser = (await userByEmail("target@auth.example.test"))!;

        const denied = await call(appHost, "/admin/list-users", { cookie });
        expect(denied.status).toBe(403);

        await getTestPool().query(
          `UPDATE "user" SET role = 'admin' WHERE email = $1`,
          [EMAIL],
        );
        const list = await call(appHost, "/admin/list-users", { cookie });
        expect(list.status).toBe(200);
        expect(((await list.json()) as { total: number }).total).toBe(2);

        const ban = await call(appHost, "/admin/ban-user", {
          method: "POST",
          cookie,
          body: { userId: targetUser.id, banReason: "test" },
        });
        expect(ban.status).toBe(200);
        expect((await userByEmail("target@auth.example.test"))!.banned).toBe(
          true,
        );
        expect(await getSession(appHost, target)).toBeNull();
        expect(
          await query(`SELECT id FROM session WHERE "userId" = $1`, [
            targetUser.id,
          ]),
        ).toEqual([]);

        // a banned user can't sign in again
        await call(appHost, "/email-otp/send-verification-otp", {
          method: "POST",
          body: { email: "target@auth.example.test", type: "sign-in" },
        });
        const { code } = emailsTo(
          "target@auth.example.test",
          "Your Agentset login code",
        ).at(-1)!.react.props;
        const again = await call(appHost, "/sign-in/email-otp", {
          method: "POST",
          body: { email: "target@auth.example.test", otp: code },
        });
        expect(again.status).toBe(403);
      });
    });
  });
}
