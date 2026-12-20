import {
  isAnsweredError,
  logUnhandledError,
  sanitizeServerFnError,
} from "@/lib/start/errors";
import nitroErrorHandler from "@/lib/start/nitro-error";
import { startInstance } from "@/start";
import { notFound, redirect } from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

const logRequestError = vi.hoisted(() => vi.fn());
vi.mock("@agentset/api/log", () => ({ logRequestError }));

afterEach(() => {
  logRequestError.mockClear();
});

const withStatus = (key: "status" | "statusCode", value: number) =>
  Object.assign(new Error("failed"), { [key]: value });

describe("isAnsweredError", () => {
  it.each([
    ["a thrown Response", new Response(null, { status: 302 })],
    ["a 4xx status", withStatus("status", 404)],
    ["a 5xx statusCode", withStatus("statusCode", 503)],
    [
      "a status on the cause",
      new Error("failed", { cause: withStatus("status", 401) }),
    ],
  ])("is true for %s", (_, error) => {
    expect(isAnsweredError(error)).toBe(true);
  });

  it.each([
    ["an error", new Error("failed")],
    ["a non-error status", withStatus("status", 200)],
    ["a string", "failed"],
    ["null", null],
  ])("is false for %s", (_, error) => {
    expect(isAnsweredError(error)).toBe(false);
  });
});

describe("logUnhandledError", () => {
  const request = new Request("https://app.example.com/api/x", {
    method: "POST",
  });

  it("logs an error Start would log raw, and hands back a bare 500", () => {
    const error = new Error("secret detail");
    const rethrown = logUnhandledError(error, request);

    expect(logRequestError).toHaveBeenCalledExactlyOnceWith(
      "Unhandled request error",
      error,
      { method: "POST" },
    );
    expect(rethrown).not.toBe(error);
    expect(rethrown).toMatchObject({
      message: "Internal Server Error",
      status: 500,
    });
    expect(isAnsweredError(rethrown)).toBe(true);
  });

  it("leaves errors Start answers unlogged", () => {
    const error = withStatus("status", 404);
    expect(logUnhandledError(error, request)).toBe(error);
    expect(logRequestError).not.toHaveBeenCalled();
  });
});

describe("Nitro error handler", () => {
  const event = {};
  const defaultHandler = (status: number, body: unknown) =>
    vi.fn(() => ({
      status,
      statusText: "x",
      headers: { "content-type": "application/json" },
      body,
    }));

  it("logs a 5xx and answers the default response", async () => {
    const error = new Error("boom");
    const res = nitroErrorHandler(error, event, {
      defaultHandler: defaultHandler(500, { error: true, status: 500 }),
    });

    expect(logRequestError).toHaveBeenCalledExactlyOnceWith(
      "Unhandled server error",
      error,
    );
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(await res.json()).toEqual({ error: true, status: 500 });
  });

  it("answers a 4xx unlogged, a string body as is", async () => {
    const res = nitroErrorHandler(new Error("bad"), event, {
      defaultHandler: defaultHandler(400, "Bad Request"),
    });
    expect(logRequestError).not.toHaveBeenCalled();
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("Bad Request");
  });
});

// what a failed database call throws (DrizzleQueryError): the query and its
// params in the message, connection details in the pg cause
const dbError = () =>
  Object.assign(
    new Error(
      'Failed query: select "id", "slug" from "hosting" where "hosting"."namespaceId" = $1\nparams: ns_secret',
    ),
    {
      name: "DrizzleQueryError",
      cause: Object.assign(
        new Error("connect ECONNREFUSED db.internal.example:5432"),
        { code: "ECONNREFUSED" },
      ),
    },
  );

describe("sanitizeServerFnError", () => {
  it("logs the error and hands back a bare 500 without its message", () => {
    const error = dbError();
    const sanitized = sanitizeServerFnError(error);

    expect(logRequestError).toHaveBeenCalledExactlyOnceWith(
      "Server function error",
      error,
    );
    expect(sanitized).toBeInstanceOf(Error);
    expect(sanitized).toMatchObject({
      message: "Internal Server Error",
      status: 500,
    });
    // Start serializes an error's own properties, the stack included
    expect(Object.keys(sanitized)).toEqual(["status"]);
    expect(sanitized).not.toHaveProperty("stack");
  });

  it.each([
    ["a redirect", () => redirect({ href: "/login" })],
    ["a not-found", () => notFound()],
    ["a thrown Response", () => new Response(null, { status: 403 })],
  ])("passes %s through unlogged", (_, make) => {
    const thrown = make();
    expect(sanitizeServerFnError(thrown)).toBe(thrown);
    expect(logRequestError).not.toHaveBeenCalled();
  });
});

describe("server function middleware", () => {
  const serverMiddleware = async () => {
    const { functionMiddleware = [] } = await startInstance.getOptions();
    expect(functionMiddleware).toHaveLength(1);
    const server = functionMiddleware[0]?.options.server;
    if (!server) throw new Error("no server middleware");
    return (next: () => Promise<unknown>): Promise<unknown> =>
      Promise.resolve(
        server({ next } as unknown as Parameters<typeof server>[0]),
      );
  };

  it("runs for every server function and answers a failure with a bare 500", async () => {
    const run = await serverMiddleware();

    const failure: unknown = await run(() => Promise.reject(dbError())).catch(
      (error: unknown) => error,
    );
    expect(failure).toMatchObject({ message: "Internal Server Error" });
    expect(String((failure as Error).message)).not.toMatch(
      /Failed query|ns_secret|db\.internal/,
    );
    expect(failure).not.toHaveProperty("cause");
    expect(logRequestError).toHaveBeenCalledOnce();
  });

  it("returns a result and rethrows redirects as they are", async () => {
    const run = await serverMiddleware();
    const result = { result: { status: "ok" } };
    await expect(run(() => Promise.resolve(result))).resolves.toBe(result);

    const thrown = redirect({ href: "/login" });
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a redirect is not an Error
    await expect(run(() => Promise.reject(thrown))).rejects.toBe(thrown);
    expect(logRequestError).not.toHaveBeenCalled();
  });
});
