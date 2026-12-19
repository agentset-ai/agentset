/**
 * YOU PROBABLY DON'T NEED TO EDIT THIS FILE, UNLESS:
 * 1. You want to modify request context (see Part 1).
 * 2. You want to create a new middleware or type of procedure (see Part 3).
 *
 * TL;DR - This is where all the tRPC server stuff is created and plugged in. The pieces you will
 * need to use are documented accordingly near the end.
 */
import { AgentsetApiError } from "@/lib/api/errors";
import { auth } from "@/lib/auth";
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod/v4";

import { db } from "@agentset/db/client";
import { isProviderUnavailableError } from "@agentset/engine/errors";

/**
 * 1. CONTEXT
 *
 * This section defines the "contexts" that are available in the backend API.
 *
 * These allow you to access things when processing a request, like the database, the session, etc.
 *
 * This helper generates the "internals" for a tRPC context. The API handler and RSC clients each
 * wrap this and provides the required context.
 *
 * @see https://trpc.io/docs/server/context
 */
export const createTRPCContext = async (opts: { headers: Headers }) => {
  const session = await auth.api.getSession({
    headers: opts.headers,
  });

  return {
    db,
    session,
    ...opts,
  };
};

/** Message for unexpected errors; their details stay in the server logs */
export const INTERNAL_ERROR_MESSAGE = "Something went wrong. Please try again.";

/**
 * 2. INITIALIZATION
 *
 * This is where the tRPC API is initialized, connecting the context and transformer. We also parse
 * ZodErrors so that you get typesafety on the frontend if your procedure fails due to validation
 * errors on the backend.
 */
const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    const isInternal = error.code === "INTERNAL_SERVER_ERROR";

    return {
      ...shape,
      message: isInternal ? INTERNAL_ERROR_MESSAGE : shape.message,
      data: {
        ...shape.data,
        zodError:
          !isInternal && error.cause instanceof ZodError
            ? error.cause.flatten()
            : null,
      },
    };
  },
});

/**
 * Create a server-side caller.
 *
 * @see https://trpc.io/docs/server/server-side-calls
 */
export const createCallerFactory = t.createCallerFactory;

/**
 * 3. ROUTER & PROCEDURE (THE IMPORTANT BIT)
 *
 * These are the pieces you use to build your tRPC API. You should import these a lot in the
 * "/src/server/api/routers" directory.
 */

/**
 * This is how you create new routers and sub-routers in your tRPC API.
 *
 * @see https://trpc.io/docs/router
 */
export const createTRPCRouter = t.router;

/**
 * Map AgentsetApiError error codes to TRPC error codes
 */
const errorCodeToTRPCCode = (
  code: string,
):
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INTERNAL_SERVER_ERROR"
  | "TOO_MANY_REQUESTS"
  | "UNPROCESSABLE_CONTENT" => {
  switch (code) {
    case "bad_request":
      return "BAD_REQUEST";
    case "unauthorized":
      return "UNAUTHORIZED";
    case "forbidden":
    case "exceeded_limit":
      return "FORBIDDEN";
    case "not_found":
      return "NOT_FOUND";
    case "conflict":
    case "invite_pending":
      return "CONFLICT";
    case "rate_limit_exceeded":
      return "TOO_MANY_REQUESTS";
    case "unprocessable_entity":
      return "UNPROCESSABLE_CONTENT";
    default:
      return "INTERNAL_SERVER_ERROR";
  }
};

/**
 * Middleware for timing procedure execution and adding an artificial delay in development.
 *
 * You can remove this if you don't like it, but it can help catch unwanted waterfalls by simulating
 * network latency that would occur in production but not in local development.
 */
const timingMiddleware = t.middleware(async ({ next, path }) => {
  const start = Date.now();

  const result = await next();

  const end = Date.now();
  console.log(`[TRPC] ${path} took ${end - start}ms to execute`);

  return result;
});

/**
 * Returns AgentsetApiErrors thrown by services with their own code and message
 */
const apiErrorMiddleware = t.middleware(async ({ next }) => {
  const result = await next();

  if (!result.ok && result.error.cause instanceof AgentsetApiError) {
    throw new TRPCError({
      code: errorCodeToTRPCCode(result.error.cause.code),
      message: result.error.cause.message,
    });
  }

  return result;
});

/**
 * Returns providers or models this deployment doesn't offer as a bad request
 */
const providerErrorMiddleware = t.middleware(async ({ next }) => {
  const result = await next();

  if (!result.ok && isProviderUnavailableError(result.error.cause)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: result.error.cause.message,
    });
  }

  return result;
});

const baseProcedure = t.procedure
  .use(providerErrorMiddleware)
  .use(apiErrorMiddleware);

/**
 * Public (unauthenticated) procedure
 *
 * This is the base piece you use to build new queries and mutations on your tRPC API. It does not
 * guarantee that a user querying is authorized, but you can still access user session data if they
 * are logged in.
 */
export const publicProcedure = baseProcedure.use(timingMiddleware);

/**
 * Protected (authenticated) procedure
 *
 * If you want a query or mutation to ONLY be accessible to logged in users, use this. It verifies
 * the session is valid and guarantees `ctx.session.user` is not null.
 *
 * @see https://trpc.io/docs/procedures
 */
export const protectedProcedure = baseProcedure.use(({ ctx, next }) => {
  if (!ctx.session) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }

  return next({
    ctx: {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
      session: ctx.session as NonNullable<typeof ctx.session>,
    },
  });
});

export type ProcedureContext = Awaited<ReturnType<typeof createTRPCContext>>;

export type ProtectedProcedureContext = ProcedureContext & {
  session: NonNullable<ProcedureContext["session"]>;
};
