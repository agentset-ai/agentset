import { afterEach, describe, expect, it, vi } from "vitest";

import { PartitionApiError, startPartitionCall } from "../src/partition-api";

const env = vi.hoisted(() => ({
  PARTITION_API_URL: "https://partition.example.com",
  PARTITION_API_KEY: "partition-test-key",
}));

vi.mock("@agentset/engine/env", () => ({ env }));

const DOCUMENT_TEXT = "Private document text";
const BODY = JSON.stringify({ text: DOCUMENT_TEXT, document_id: "doc_1" });

const stubFetch = (response: Response) => {
  const fetchMock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const jsonResponse = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const failure = (path: "/ingest" | "/crawl" = "/ingest") =>
  startPartitionCall(path, BODY).then(
    () => expect.unreachable("the call should fail"),
    (error: unknown) => error as Error,
  );

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("startPartitionCall", () => {
  it("posts the body to the endpoint and returns the call id", async () => {
    const fetchMock = stubFetch(jsonResponse({ call_id: "call_1" }, 200));

    await expect(startPartitionCall("/ingest", BODY)).resolves.toBe("call_1");
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      `${env.PARTITION_API_URL}/ingest`,
      {
        method: "POST",
        headers: {
          "api-key": env.PARTITION_API_KEY,
          "Content-Type": "application/json",
        },
        body: BODY,
      },
    );
  });

  it("names the path and status of a non-JSON error page", async () => {
    stubFetch(
      new Response("<html><body>502 Bad Gateway</body></html>", {
        status: 502,
        headers: { "content-type": "text/html" },
      }),
    );

    const error = await failure();

    expect(error).toBeInstanceOf(PartitionApiError);
    expect(error).toMatchObject({
      name: "PartitionApiError",
      status: 502,
      message: "Partition API /ingest returned HTTP 502: non-JSON body",
    });
  });

  it("keeps the API's host and key and the request out of the message", async () => {
    stubFetch(jsonResponse({ detail: "Service unavailable" }, 503));

    const { message } = await failure("/crawl");

    expect(message).toBe(
      "Partition API /crawl returned HTTP 503: Service unavailable",
    );
    expect(message).not.toContain(new URL(env.PARTITION_API_URL).host);
    expect(message).not.toContain(env.PARTITION_API_KEY);
    expect(message).not.toContain(DOCUMENT_TEXT);
  });

  it.each([
    ["detail", { detail: "Unsupported file type" }],
    ["error", { error: "Unsupported file type" }],
    ["message", { message: "Unsupported file type" }],
  ])("surfaces the API's error message in `%s`", async (_field, body) => {
    stubFetch(jsonResponse(body, 422));

    await expect(failure()).resolves.toMatchObject({
      status: 422,
      message: "Partition API /ingest returned HTTP 422: Unsupported file type",
    });
  });

  it("shortens a long error message to one line", async () => {
    stubFetch(jsonResponse({ error: `Traceback\n  ${"x".repeat(300)}` }, 500));

    const { message } = await failure();

    expect(message).toBe(
      `Partition API /ingest returned HTTP 500: Traceback ${"x".repeat(190)}...`,
    );
  });

  it("leaves out error details that aren't a message", async () => {
    // validation errors echo the request's values
    stubFetch(
      jsonResponse(
        {
          detail: [
            {
              loc: ["body", "url"],
              msg: "Field required",
              input: { text: DOCUMENT_TEXT },
            },
          ],
        },
        422,
      ),
    );

    const { message } = await failure();

    expect(message).toBe(
      "Partition API /ingest returned HTTP 422: no error message",
    );
  });

  it("names an empty error response", async () => {
    stubFetch(new Response(null, { status: 504 }));

    await expect(failure()).resolves.toMatchObject({
      status: 504,
      message: "Partition API /ingest returned HTTP 504: empty body",
    });
  });

  it.each([
    ["a non-JSON body", () => new Response("OK"), "non-JSON body"],
    ["no call id", () => jsonResponse({ ok: true }, 200), "no call id"],
    [
      "an empty call id",
      () => jsonResponse({ call_id: "" }, 200),
      "no call id",
    ],
  ])("fails a 200 response with %s", async (_label, response, reason) => {
    stubFetch(response());

    await expect(failure()).resolves.toMatchObject({
      status: 200,
      message: `Partition API /ingest returned HTTP 200: ${reason}`,
    });
  });

  it("fails an unreachable API without its host", async () => {
    const fetchMock = vi.fn().mockRejectedValue(
      new TypeError("fetch failed", {
        cause: new Error("getaddrinfo ENOTFOUND partition.example.com"),
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const error = await failure("/crawl");
    expect(error).toBeInstanceOf(PartitionApiError);
    expect(error).toMatchObject({
      status: undefined,
      message: "Partition API /crawl failed: network error",
    });
    expect(error.cause).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("names the network error's code, not its host", async () => {
    const cause = Object.assign(
      new Error("connect ECONNREFUSED 10.0.0.1:443 partition.example.com"),
      { code: "ECONNREFUSED" },
    );
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed", { cause })),
    );

    await expect(failure()).resolves.toMatchObject({
      status: undefined,
      message: "Partition API /ingest failed: network error (ECONNREFUSED)",
    });
  });

  it("fails a response whose body can't be read", async () => {
    const response = new Response(null, { status: 200 });
    const cause = Object.assign(new Error("other side closed"), {
      code: "UND_ERR_SOCKET",
    });
    vi.spyOn(response, "text").mockRejectedValue(
      new TypeError("terminated", { cause }),
    );
    stubFetch(response);

    await expect(failure()).resolves.toMatchObject({
      status: 200,
      message:
        "Partition API /ingest returned HTTP 200: body not read (UND_ERR_SOCKET)",
    });
  });

  // the API may have started the call before the gateway gave up
  it.each([429, 502, 503, 504])(
    "does not repeat a call that failed with %i",
    async (status) => {
      const fetchMock = stubFetch(jsonResponse({}, status));

      await expect(failure()).resolves.toBeInstanceOf(PartitionApiError);
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );
});
