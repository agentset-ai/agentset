import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";

import { mockWebEnv } from "./helpers/env";

type Region = "us" | "eu";

const DETAIL = "connect ECONNREFUSED 10.0.0.1:5432 for owner@example.com";

// The dashboard's tRPC route, serving a test router built from the app's
// procedures
const loadRoute = async (region: Region = "us") => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_DEPLOYMENT_REGION", region);
  // deployments run in production mode: responses carry no stack traces
  vi.stubEnv("NODE_ENV", "production");

  mockWebEnv(() => ({ env: { NODE_ENV: "production" } }));
  vi.doMock("@agentset/db/client", () => ({ db: {} }));
  vi.doMock("@/lib/auth", () => ({
    getAppSession: () => Promise.resolve({ user: { id: "user_1" } }),
  }));
  vi.doMock("@/server/api/root", async () => {
    const { TRPCError } = await import("@trpc/server");
    const { AgentsetApiError } = await import("@/lib/api/errors");
    const { createTRPCRouter, protectedProcedure } =
      await import("@/server/api/trpc");

    return {
      appRouter: createTRPCRouter({
        unexpected: protectedProcedure.query(() => {
          throw new Error(DETAIL);
        }),
        internal: protectedProcedure.query(() => {
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: DETAIL,
          });
        }),
        notFound: protectedProcedure.query(() => {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Namespace not found",
          });
        }),
        conflict: protectedProcedure.mutation(() => {
          throw new AgentsetApiError({
            code: "conflict",
            message: "A Webhook with this URL already exists.",
          });
        }),
        serviceFailure: protectedProcedure.mutation(() => {
          throw new AgentsetApiError({
            code: "internal_server_error",
            message: DETAIL,
          });
        }),
        validated: protectedProcedure
          .input(z.object({ name: z.string().min(1) }))
          .mutation(({ input }) => input),
      }),
    };
  });

  const { GET, POST } =
    await import("@/app/api/(internal-api)/trpc/[trpc]/route");
  const { INTERNAL_ERROR_MESSAGE } = await import("@/server/api/trpc");

  return { GET, POST, INTERNAL_ERROR_MESSAGE };
};

type Handler = Awaited<ReturnType<typeof loadRoute>>["GET"];
type ErrorBody = {
  error: {
    json: {
      message: string;
      data: { code: string; httpStatus: number; zodError: unknown };
    };
  };
};

const query = async (handler: Handler, path: string) => {
  const res = await handler(
    new Request(`https://app.test/api/trpc/${path}`) as never,
  );
  return { status: res.status, body: (await res.json()) as ErrorBody };
};

const mutate = async (handler: Handler, path: string, input?: unknown) => {
  const res = await handler(
    new Request(`https://app.test/api/trpc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ json: input }),
    }) as never,
  );
  return { status: res.status, body: (await res.json()) as ErrorBody };
};

const silenceConsole = () => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  return vi.spyOn(console, "error").mockImplementation(() => undefined);
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
  vi.doUnmock("@agentset/db/client");
  vi.doUnmock("@/lib/auth");
  vi.doUnmock("@/server/api/root");
});

describe("tRPC error responses", () => {
  it("returns a generic message for unexpected errors", async () => {
    silenceConsole();
    const { GET, INTERNAL_ERROR_MESSAGE } = await loadRoute();

    const { status, body } = await query(GET, "unexpected");

    expect(status).toBe(500);
    expect(body.error.json.message).toBe(INTERNAL_ERROR_MESSAGE);
    expect(body.error.json.data.code).toBe("INTERNAL_SERVER_ERROR");
    expect(JSON.stringify(body)).not.toContain("10.0.0.1");
  });

  it("returns a generic message for explicit internal errors", async () => {
    silenceConsole();
    const { GET, INTERNAL_ERROR_MESSAGE } = await loadRoute();

    const { status, body } = await query(GET, "internal");

    expect(status).toBe(500);
    expect(body.error.json.message).toBe(INTERNAL_ERROR_MESSAGE);
  });

  it("keeps messages of expected errors", async () => {
    const { GET } = await loadRoute();

    const { status, body } = await query(GET, "notFound");

    expect(status).toBe(404);
    expect(body.error.json.message).toBe("Namespace not found");
  });

  it("returns service errors with their own status and message", async () => {
    const { POST } = await loadRoute();

    const { status, body } = await mutate(POST, "conflict");

    expect(status).toBe(409);
    expect(body.error.json.message).toBe(
      "A Webhook with this URL already exists.",
    );
  });

  it("returns a generic message for internal service errors", async () => {
    silenceConsole();
    const { POST, INTERNAL_ERROR_MESSAGE } = await loadRoute();

    const { status, body } = await mutate(POST, "serviceFailure");

    expect(status).toBe(500);
    expect(body.error.json.message).toBe(INTERNAL_ERROR_MESSAGE);
  });

  it("keeps validation details for bad input", async () => {
    const { POST } = await loadRoute();

    const { status, body } = await mutate(POST, "validated", { name: "" });

    expect(status).toBe(400);
    expect(body.error.json.data.zodError).toMatchObject({
      fieldErrors: { name: expect.any(Array) as unknown },
    });
  });

  it("logs unexpected errors on us", async () => {
    const consoleError = silenceConsole();
    const { GET } = await loadRoute("us");

    await query(GET, "unexpected");

    expect(consoleError).toHaveBeenCalledWith(
      "tRPC failed on unexpected",
      expect.objectContaining({ message: DETAIL }),
    );
  });

  it("logs only the error type and path on eu", async () => {
    const consoleError = silenceConsole();
    const { GET } = await loadRoute("eu");

    await query(GET, "unexpected");

    expect(consoleError).toHaveBeenCalledWith("tRPC failed on unexpected", {
      error: { name: "Error" },
      context: { path: "unexpected" },
    });
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("10.0.0.1");
  });

  it("doesn't log expected errors", async () => {
    const consoleError = silenceConsole();
    const { GET } = await loadRoute();

    await query(GET, "notFound");

    expect(consoleError).not.toHaveBeenCalled();
  });
});
