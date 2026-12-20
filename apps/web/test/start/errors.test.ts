import { isAnsweredError, logUnhandledError } from "@/lib/start/errors";
import nitroErrorHandler from "@/lib/start/nitro-error";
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
