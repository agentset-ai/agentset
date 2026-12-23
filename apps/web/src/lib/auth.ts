import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { waitUntil } from "@vercel/functions";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin, emailOTP, magicLink, organization } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";

import { createApiKey } from "@agentset/api/services/api-key/create";
import { getNewestOrganizationId } from "@agentset/api/services/organizations/newest";
import * as tables from "@agentset/db";
import { db } from "@agentset/db/client";
import {
  InviteUserEmail,
  LoginEmail,
  OTPEmail,
  sendEmail,
  WelcomeEmail,
} from "@agentset/emails";
import { logError } from "@agentset/utils";

import { env } from "../env.server";
import { getSocialProviders, getTrustedProviders } from "./auth-providers";
import { APP_DOMAIN, HOSTING_PREFIX } from "./constants";
import {
  defaultOrganizationSlug,
  organizationSlugError,
} from "./organization-slug";
import { canUseSession, isAppHost, normalizeHost } from "./session-host";
import { sessionHost } from "./session-host-plugin";
import { getBaseUrl } from "./utils";

/**
 * better-auth for every host. Cookies of server-side `auth.api` calls go
 * through `tanstackStartCookies()` (last plugin); work after the response,
 * better-auth's deferred work included, goes to the platform's `waitUntil`.
 * `session.cookieCache` stays off until the auth secret is rotated (LS-2).
 *
 * Storage: the Drizzle adapter (`relations-v2`, the entry for drizzle-orm
 * 1.x) on the process's pool. Model and field names are the schema's keys
 * (no `usePlural`, no `camelCase`); plugin fields (admin, organization,
 * `session.host`, `user.referrerDomain`) are columns of these tables. Joins
 * stay off: related rows load with separate queries, as with Prisma. No
 * `transaction` (Prisma's adapter ran without one too).
 */

/** The tables better-auth reads and writes, by model name. */
const authSchema = {
  user: tables.user,
  session: tables.session,
  account: tables.account,
  verification: tables.verification,
  organization: tables.organization,
  member: tables.member,
  invitation: tables.invitation,
};

/** Runs work once the response is sent. */
const afterResponse = (task: () => Promise<void>) => {
  void waitUntil(
    task().catch((error: unknown) =>
      logError("Failed to run work after the response", error),
    ),
  );
};

/**
 * Refuses a slug no organization may take (lib/organization-slug.ts).
 * `organizationId`: the organization renamed, which keeps the slug it has,
 * even one from before these rules. No slug: an update that leaves it.
 */
const checkOrganizationSlug = async (
  slug: string | undefined,
  organizationId?: string,
) => {
  if (slug === undefined) return;
  const error = organizationSlugError(slug);
  if (!error) return;
  if (organizationId) {
    // organization hooks get no endpoint context; every instance has the
    // same database
    const { adapter } = await auth.$context;
    const current = await adapter.findOne<{ slug: string }>({
      model: "organization",
      where: [{ field: "id", value: organizationId }],
      select: ["slug"],
    });
    if (current?.slug === slug) return;
  }
  throw APIError.from("BAD_REQUEST", error);
};

export const getAuthBaseUrl = (host: string) => {
  const isLocalhost =
    host.startsWith("localhost:") || host.includes(".localhost:");
  return isLocalhost ? `http://${host}` : `https://${host}`;
};

export const makeAuth = (params?: { baseUrl: string; isHosting: boolean }) => {
  const isUsingDefaultUrl = params?.baseUrl === env.BETTER_AUTH_URL;
  const socialProviders = getSocialProviders(env);

  return betterAuth({
    appName: "Agentset",
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: authSchema,
    }),
    advanced: {
      database: { joins: false },
      useSecureCookies: true,
      backgroundTasks: {
        handler: (promise: Promise<unknown>) => void waitUntil(promise),
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 14, // 14 days
      // list-sessions requires a fresh session (measured from createdAt) since 1.6
      freshAge: 0,
    },
    ...(params
      ? {
          baseURL: params.baseUrl,
          trustedOrigins: [params.baseUrl],
        }
      : {}),
    secret: env.BETTER_AUTH_SECRET,
    socialProviders,
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // magic links are only sent from app hosts; other hosts (custom
        // hosting domains) sign in with an email code instead
        if (
          ctx.path === "/sign-in/magic-link" &&
          params &&
          !isAppHost(new URL(params.baseUrl).host)
        ) {
          throw new APIError("FORBIDDEN", {
            message:
              "Magic link sign-in is not available on this domain. Use a login code instead.",
          });
        }

        // a slug create would refuse is not available either
        if (ctx.path === "/organization/check-slug") {
          const slug = (ctx.body as { slug?: unknown } | undefined)?.slug;
          if (typeof slug === "string") await checkOrganizationSlug(slug);
        }
      }),
    },
    plugins: [
      // first, so other plugins' before hooks only see sessions usable here
      sessionHost({ host: params ? new URL(params.baseUrl).host : null }),
      admin(),
      organization({
        // organizations are deleted through the app (organizations.delete)
        disableOrganizationDeletion: true,
        // the before hooks run after the plugin's own checks (session,
        // membership, slug taken)
        organizationHooks: {
          async beforeCreateOrganization({ organization }) {
            await checkOrganizationSlug(organization.slug);
          },
          async beforeUpdateOrganization({ organization, member }) {
            await checkOrganizationSlug(
              organization.slug,
              member.organizationId,
            );
          },
          async afterCreateOrganization(data) {
            // create default api key
            await createApiKey({
              organizationId: data.organization.id,
              label: "Default API Key",
              scope: "all",
            });
          },
        },
        sendInvitationEmail: async ({ email, organization, id, inviter }) => {
          const url = `${getBaseUrl()}/invitation/${id}`;
          await sendEmail({
            email,
            subject:
              "You've been invited to join an organization on Agentset.ai",
            react: InviteUserEmail({
              email,
              url,
              organizationName: organization.name,
              organizationUserEmail: inviter.user.email,
              organizationUser: inviter.user.name || null,
              domain: APP_DOMAIN,
            }),
          });
        },
      }),
      magicLink({
        sendMagicLink: async ({ email, url }) => {
          await sendEmail({
            email,
            subject: "Your Agentset login link",
            react: LoginEmail({ loginLink: url, email, domain: APP_DOMAIN }),
          });
        },
      }),
      emailOTP({
        async sendVerificationOTP({ email, otp, type }) {
          // Send the OTP for sign in
          if (type === "sign-in") {
            await sendEmail({
              email,
              subject: "Your Agentset login code",
              react: OTPEmail({ code: otp, email }),
            });
          }
        },
      }),
      // last: cookies set by later plugins' after hooks would be missed
      tanstackStartCookies(),
    ],
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: getTrustedProviders(socialProviders),
        allowDifferentEmails: false,
      },
    },
    user: {
      additionalFields: {
        referrerDomain: {
          type: "string",
          required: false,
          // set by databaseHooks only; email-otp sign-up accepts extra fields since 1.5
          input: false,
        },
      },
    },
    databaseHooks: {
      user: {
        create: {
          // TODO: track the hosting id
          before:
            !isUsingDefaultUrl && params
              ? // eslint-disable-next-line @typescript-eslint/require-await
                async (user) => {
                  const domain = new URL(params.baseUrl).host;

                  return {
                    data: {
                      ...user,
                      referrerDomain: domain,
                    },
                  };
                }
              : undefined,
          after: async (user) => {
            // only send welcome email if using default url
            if (isUsingDefaultUrl && !params.isHosting) {
              afterResponse(async () => {
                await sendEmail({
                  email: user.email,
                  subject: "Welcome to Agentset",
                  react: WelcomeEmail({
                    name: user.name || null,
                    email: user.email,
                    domain: APP_DOMAIN,
                  }),
                  variant: "marketing",
                });
              });
            }

            // create default org for user
            await auth.api.createOrganization({
              body: {
                userId: user.id,
                name: `${user.name ? `${user.name}'s` : "First"} Organization`,
                slug: defaultOrganizationSlug(user.name),
              },
            });
          },
        },
      },
      session: {
        create: {
          async before(session) {
            return {
              data: {
                ...session,
                activeOrganizationId: await getNewestOrganizationId(
                  session.userId,
                ),
              },
            };
          },
        },
      },
    },
  });
};

// server-side instance: only sessions usable for app access resolve here
export const auth = makeAuth();

// the session for app access (dashboard, RPC, internal routes)
export const getAppSession = async (headersObj: Headers) => {
  const session = await auth.api.getSession({ headers: headersObj });
  return session && canUseSession(session.session, { scope: "app" })
    ? session
    : null;
};

// auth instances for hosts, most recently used last; bounded, since hosts come
// from request headers
const hostAuths = new Map<string, ReturnType<typeof makeAuth>>();
const MAX_HOST_AUTHS = 100;

const getHostAuth = (host: string) => {
  const key = normalizeHost(host);
  const instance =
    hostAuths.get(key) ??
    makeAuth({ baseUrl: getAuthBaseUrl(key), isHosting: !isAppHost(key) });

  hostAuths.delete(key);
  hostAuths.set(key, instance);
  if (hostAuths.size > MAX_HOST_AUTHS) {
    hostAuths.delete(hostAuths.keys().next().value!);
  }
  return instance;
};

// the session get-session on `host` returns for this request's cookies;
// rejects when it can't be loaded (e.g. the database is down, or `host` is
// not a valid host)
export const loadSessionForHost = async (
  headersObj: Headers,
  host: string | null,
) =>
  (host ? getHostAuth(host) : auth).api.getSession({
    headers: new Headers({ cookie: headersObj.get("cookie") ?? "" }),
  });

// the same, with no session when it can't be loaded
export const getSessionForHost = (headersObj: Headers, host: string | null) =>
  loadSessionForHost(headersObj, host).catch(() => null);

/**
 * `/api/auth/*` on every host (app hosts, hosting custom domains): an
 * auth instance for the request host (its `baseURL` and only trusted
 * origin), so sign-in links and cookies stay on that host. A sign-in that
 * returns to a path-mode hosting (`callbackURL` under `/a/`) is a hosting
 * sign-in: no welcome email.
 */
export const handleAuthRequest = (request: Request) => {
  const host = request.headers.get("host");
  if (!host) {
    return Promise.resolve(
      Response.json({ message: "host is required" }, { status: 400 }),
    );
  }
  const baseUrl = getAuthBaseUrl(host);

  const callbackURL = new URL(request.url).searchParams.get("callbackURL");
  const isHosting = callbackURL?.startsWith(HOSTING_PREFIX) ?? false;

  return makeAuth({ baseUrl, isHosting }).handler(request);
};
