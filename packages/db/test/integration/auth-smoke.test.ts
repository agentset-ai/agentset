/**
 * better-auth on the Drizzle schema through
 * `@better-auth/drizzle-adapter/relations-v2` (the entry that matches
 * drizzle-orm 1.x; L4-09 switches apps/web to it). Mirrors the plugins and
 * hooks of apps/web/src/lib/auth.ts that touch the database: admin,
 * organization (afterCreateOrganization inserts the default API key),
 * magicLink, emailOTP, user.referrerDomain, session.host, and the
 * session.create.before newest-org lookup via an RQBv2 relation filter.
 */
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth } from "better-auth";
import { admin, emailOTP, magicLink, organization } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { getTestPool, truncateAll } from "@agentset/test-utils/pg";

import type { Db } from "../../src/drizzle/client";
import * as schema from "../../src/drizzle/client";

const BASE_URL = "https://hosting.example.test";
const HOST = new URL(BASE_URL).host;

interface Mail {
  kind: "invite" | "magic" | "otp";
  to: string;
  payload: string;
}

const makeAuth = (
  db: Db,
  options: { joins: boolean; transaction: boolean },
) => {
  const outbox: Mail[] = [];
  const auth = betterAuth({
    appName: "Agentset",
    baseURL: BASE_URL,
    trustedOrigins: [BASE_URL],
    secret: "test-better-auth-secret-000000000000000000",
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        organization: schema.organization,
        member: schema.member,
        invitation: schema.invitation,
      },
      transaction: options.transaction,
    }),
    advanced: {
      useSecureCookies: true,
      database: { joins: options.joins },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14,
      freshAge: 0,
      additionalFields: {
        host: { type: "string", required: false, input: false },
      },
    },
    telemetry: { enabled: false },
    logger: { level: "error" },
    plugins: [
      admin(),
      organization({
        organizationHooks: {
          async afterCreateOrganization({ organization: org }) {
            await db.insert(schema.organizationApiKey).values({
              organizationId: org.id,
              label: "Default API Key",
              scope: "all",
              key: `agentset_test_${org.id}`,
            });
          },
        },
        // eslint-disable-next-line @typescript-eslint/require-await
        sendInvitationEmail: async ({ email, id }) => {
          outbox.push({ kind: "invite", to: email, payload: id });
        },
      }),
      magicLink({
        // eslint-disable-next-line @typescript-eslint/require-await
        sendMagicLink: async ({ email, token }) => {
          outbox.push({ kind: "magic", to: email, payload: token });
        },
      }),
      emailOTP({
        // eslint-disable-next-line @typescript-eslint/require-await
        async sendVerificationOTP({ email, otp, type }) {
          if (type === "sign-in") {
            outbox.push({ kind: "otp", to: email, payload: otp });
          }
        },
      }),
    ],
    user: {
      additionalFields: {
        referrerDomain: { type: "string", required: false, input: false },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // eslint-disable-next-line @typescript-eslint/require-await
          before: async (user) => ({
            data: { ...user, referrerDomain: HOST },
          }),
          after: async (user) => {
            await auth.api.createOrganization({
              body: {
                userId: user.id,
                name: `${user.name}'s Organization`,
                slug: `org-${user.id.slice(0, 8).toLowerCase()}`,
              },
            });
          },
        },
      },
      session: {
        create: {
          async before(session) {
            // apps/web: newest org via Prisma `members: { some: { userId } }`
            const org = await db.query.organization.findFirst({
              where: { members: { userId: session.userId } },
              columns: { id: true },
              orderBy: { createdAt: "desc" },
            });
            return {
              data: { ...session, activeOrganizationId: org?.id, host: HOST },
            };
          },
        },
      },
    },
  });
  return { auth, outbox };
};

const cookieFrom = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";")[0])
    .join("; ");

const headers = (cookie?: string) =>
  new Headers({ origin: BASE_URL, ...(cookie ? { cookie } : {}) });

describe.each([
  { joins: false, transaction: false },
  { joins: false, transaction: true },
  { joins: true, transaction: false },
  { joins: true, transaction: true },
])(
  "better-auth on Drizzle (joins $joins, transaction $transaction)",
  (options) => {
    it("sign-up, org, invitation, OTP, admin and sign-out flows", async () => {
      const pool = getTestPool();
      await truncateAll(pool);
      const db = schema.createDb(pool);
      const { auth, outbox } = makeAuth(db, options);

      // magic-link sign-up
      await auth.api.signInMagicLink({
        body: { email: "owner@example.test", name: "Owner" },
        headers: headers(),
      });
      const token = outbox.find((mail) => mail.kind === "magic")?.payload;
      expect(token).toBeTruthy();
      const verified = await auth.api.magicLinkVerify({
        query: { token: token! },
        headers: headers(),
        asResponse: true,
      });
      const ownerCookie = cookieFrom(verified);
      expect(ownerCookie).toContain("session_token");

      const session = await auth.api.getSession({
        headers: headers(ownerCookie),
      });
      expect(session?.user).toMatchObject({
        email: "owner@example.test",
        referrerDomain: HOST,
      });

      const owner = await db.query.user.findFirst({
        where: { email: "owner@example.test" },
        with: { members: { with: { organization: true } }, sessions: true },
      });
      const firstOrg = owner?.members[0]?.organization;
      // hook-created org with Agentset defaults filled by the database
      expect(owner?.members).toHaveLength(1);
      expect(owner?.members[0]?.role).toBe("owner");
      expect(owner?.members[0]?.createdAt).toBeInstanceOf(Date);
      expect(firstOrg).toMatchObject({ pagesLimit: 1000, plan: "free" });
      expect(session?.session.activeOrganizationId).toBe(firstOrg?.id);
      // session.host is written through the adapter
      expect(owner?.sessions.map((s) => s.host)).toEqual([HOST]);
      expect(
        await db.$count(
          schema.organizationApiKey,
          eq(schema.organizationApiKey.organizationId, firstOrg!.id),
        ),
      ).toBe(1);

      // second org with the session
      const second = await auth.api.createOrganization({
        body: { name: "Second", slug: "second-org" },
        headers: headers(ownerCookie),
      });
      expect(second.slug).toBe("second-org");
      await auth.api.setActiveOrganization({
        body: { organizationId: second.id },
        headers: headers(ownerCookie),
      });
      const orgs = await auth.api.listOrganizations({
        headers: headers(ownerCookie),
      });
      expect(orgs).toHaveLength(2);
      const full = await auth.api.getFullOrganization({
        query: { organizationId: second.id },
        headers: headers(ownerCookie),
      });
      expect(full?.members).toHaveLength(1);
      expect(full?.members[0]?.user.email).toBe("owner@example.test");

      // invitation accepted by a user who signs up with an email code
      const invitation = await auth.api.createInvitation({
        body: {
          email: "invitee@example.test",
          role: "member",
          organizationId: second.id,
        },
        headers: headers(ownerCookie),
      });
      expect(outbox.some((mail) => mail.kind === "invite")).toBe(true);
      const invitations = await auth.api.listInvitations({
        query: { organizationId: second.id },
        headers: headers(ownerCookie),
      });
      expect(invitations).toHaveLength(1);

      await auth.api.sendVerificationOTP({
        body: { email: "invitee@example.test", type: "sign-in" },
        headers: headers(),
      });
      const otp = outbox.find((mail) => mail.kind === "otp")?.payload;
      const signedIn = await auth.api.signInEmailOTP({
        body: { email: "invitee@example.test", otp: otp! },
        headers: headers(),
        asResponse: true,
      });
      const inviteeCookie = cookieFrom(signedIn);
      expect(inviteeCookie).toContain("session_token");

      const accepted = await auth.api.acceptInvitation({
        body: { invitationId: invitation.id },
        headers: headers(inviteeCookie),
      });
      expect(accepted.member.role).toBe("member");
      const members = await auth.api.listMembers({
        query: { organizationId: second.id },
        headers: headers(ownerCookie),
      });
      expect(members.members).toHaveLength(2);
      const stored = await db.query.invitation.findFirst({
        where: { id: invitation.id },
        columns: { status: true },
      });
      expect(stored?.status).toBe("accepted");

      // admin plugin
      await db
        .update(schema.user)
        .set({ role: "admin" })
        .where(eq(schema.user.id, owner!.id));
      const users = await auth.api.listUsers({
        query: { limit: 10, sortBy: "createdAt", sortDirection: "desc" },
        headers: headers(ownerCookie),
      });
      expect(users.total).toBe(2);
      const invitee = await db.query.user.findFirst({
        where: { email: "invitee@example.test" },
        columns: { id: true },
      });
      await auth.api.banUser({
        body: { userId: invitee!.id, banReason: "test" },
        headers: headers(ownerCookie),
      });
      expect(
        await db.query.user.findFirst({
          where: { id: invitee!.id },
          columns: { banned: true, banReason: true },
        }),
      ).toEqual({ banned: true, banReason: "test" });
      await auth.api.unbanUser({
        body: { userId: invitee!.id },
        headers: headers(ownerCookie),
      });
      await auth.api.impersonateUser({
        body: { userId: invitee!.id },
        headers: headers(ownerCookie),
        asResponse: true,
      });
      const impersonation = await db.query.session.findFirst({
        where: { userId: invitee!.id, impersonatedBy: { isNotNull: true } },
        columns: { impersonatedBy: true },
      });
      expect(impersonation?.impersonatedBy).toBe(owner!.id);

      const sessions = await auth.api.listSessions({
        headers: headers(ownerCookie),
      });
      expect(sessions.length).toBeGreaterThanOrEqual(1);

      await auth.api.signOut({ headers: headers(ownerCookie) });
      expect(
        await auth.api.getSession({ headers: headers(ownerCookie) }),
      ).toBeNull();
    });
  },
);
