import type { nextCookies } from "better-auth/next-js";
import type { tanstackStartCookies } from "better-auth/tanstack-start";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin, emailOTP, magicLink, organization } from "better-auth/plugins";
import { nanoid } from "nanoid";

import { createApiKey } from "@agentset/api/services/api-key/create";
import { db } from "@agentset/db/client";
import {
  InviteUserEmail,
  LoginEmail,
  OTPEmail,
  sendEmail,
  WelcomeEmail,
} from "@agentset/emails";
import { toSlug } from "@agentset/utils";

import { env } from "../env.server";
import { getSocialProviders, getTrustedProviders } from "./auth-providers";
import { APP_DOMAIN, HOSTING_PREFIX } from "./constants";
import {
  isReservedOrganizationSlug,
  RESERVED_ORGANIZATION_SLUG_ERROR,
} from "./organization-slug";
import { canUseSession, isAppHost, normalizeHost } from "./session-host";
import { sessionHost } from "./session-host-plugin";
import { getBaseUrl } from "./utils";

/**
 * Runs work once the response is sent: Next's `after()`, or the platform's
 * `waitUntil` on TanStack Start.
 */
export type AfterResponse = (task: () => Promise<void>) => void;

/** What a framework plugs into the shared setup. */
export interface AuthFramework {
  afterResponse: AfterResponse;
  /**
   * The framework's cookie plugin (`nextCookies`, `tanstackStartCookies`),
   * so cookies set by server-side `auth.api` calls reach the response. It
   * goes last: cookies set by later plugins' after hooks would be missed.
   */
  cookies: typeof nextCookies | typeof tanstackStartCookies;
  /** better-auth's handler for work it defers past the response */
  backgroundTasks?: (promise: Promise<unknown>) => void;
}

/**
 * The slug an organization create, slug check or update asks for (the
 * organization plugin's routes, also called through `auth.api`).
 */
const requestedOrganizationSlug = (path: string | undefined, body: unknown) => {
  const fields =
    path === "/organization/update"
      ? (body as { data?: { slug?: unknown } } | undefined)?.data
      : path === "/organization/create" || path === "/organization/check-slug"
        ? (body as { slug?: unknown } | undefined)
        : undefined;
  return typeof fields?.slug === "string" ? fields.slug : undefined;
};

export const getAuthBaseUrl = (host: string) => {
  const isLocalhost =
    host.startsWith("localhost:") || host.includes(".localhost:");
  return isLocalhost ? `http://${host}` : `https://${host}`;
};

/**
 * The app's better-auth setup, framework-agnostic: `lib/auth.ts` (Next)
 * and `lib/start/auth.ts` (TanStack Start) each create one module.
 */
export const createAuthModule = ({
  afterResponse,
  cookies,
  backgroundTasks,
}: AuthFramework) => {
  const makeAuth = (params?: { baseUrl: string; isHosting: boolean }) => {
    const isUsingDefaultUrl = params?.baseUrl === env.BETTER_AUTH_URL;
    const socialProviders = getSocialProviders(env);

    return betterAuth({
      appName: "Agentset",
      database: prismaAdapter(db, {
        provider: "postgresql",
      }),
      advanced: {
        useSecureCookies: true,
        ...(backgroundTasks && {
          backgroundTasks: { handler: backgroundTasks },
        }),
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

          // reserved organization slugs (lib/organization-slug.ts): never
          // created or renamed to; an organization that has one keeps it
          // (on another, the update's own check answers "taken")
          const slug = requestedOrganizationSlug(ctx.path, ctx.body);
          if (slug === undefined || !isReservedOrganizationSlug(slug)) return;
          if (ctx.path === "/organization/update") {
            const holder = await ctx.context.adapter.findOne({
              model: "organization",
              where: [{ field: "slug", value: slug }],
            });
            if (holder) return;
          }
          throw APIError.from("BAD_REQUEST", RESERVED_ORGANIZATION_SLUG_ERROR);
        }),
      },
      plugins: [
        // first, so other plugins' before hooks only see sessions usable here
        sessionHost({ host: params ? new URL(params.baseUrl).host : null }),
        admin(),
        organization({
          // organizations are deleted through the app (organizations.delete)
          disableOrganizationDeletion: true,
          organizationHooks: {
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
        // last, see AuthFramework
        cookies(),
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
                  slug: toSlug(user.name || "org", nanoid(9)),
                },
              });
            },
          },
        },
        session: {
          create: {
            async before(session) {
              // get the newest org for the user
              const org = await db.organization.findFirst({
                where: {
                  members: {
                    some: { userId: session.userId },
                  },
                },
                select: { id: true },
                orderBy: {
                  createdAt: "desc",
                },
              });

              return {
                data: {
                  ...session,
                  activeOrganizationId: org?.id,
                },
              };
            },
          },
        },
      },
    });
  };

  // server-side instance: only sessions usable for app access resolve here
  const auth = makeAuth();

  // the session for app access (dashboard, RPC, internal routes)
  const getAppSession = async (headersObj: Headers) => {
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
  const loadSessionForHost = async (headersObj: Headers, host: string | null) =>
    (host ? getHostAuth(host) : auth).api.getSession({
      headers: new Headers({ cookie: headersObj.get("cookie") ?? "" }),
    });

  // the same, with no session when it can't be loaded
  const getSessionForHost = (headersObj: Headers, host: string | null) =>
    loadSessionForHost(headersObj, host).catch(() => null);

  /**
   * `/api/auth/*` on every host (app hosts, hosting custom domains): an
   * auth instance for the request host (its `baseURL` and only trusted
   * origin), so sign-in links and cookies stay on that host. A sign-in that
   * returns to a path-mode hosting (`callbackURL` under `/a/`) is a hosting
   * sign-in: no welcome email.
   */
  const handleAuthRequest = (request: Request) => {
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

  return {
    makeAuth,
    auth,
    getAppSession,
    loadSessionForHost,
    getSessionForHost,
    handleAuthRequest,
  };
};
