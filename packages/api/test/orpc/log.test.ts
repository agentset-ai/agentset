/**
 * What the oRPC error interceptor logs: US logs the error itself, EU only
 * its type and the IDs (logRequestError). Either way the response is the
 * generic 500 (RT-S9).
 */
import { inspect } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Region } from "@agentset/test-utils/region";

import * as fake from "./fake";
import { loadBoundary, unmockBoundary } from "./harness";

const KEYS: Record<Region, string> = {
  us: "agentset_prokey",
  eu: "agentset_eu_prokey",
};
const BODY_MARKER = "body-marker-91c2";
const GENERIC_500 = {
  success: false,
  error: {
    code: "internal_server_error",
    message:
      "An internal server error occurred. Please contact our support if the problem persists.",
    doc_url:
      "https://docs.agentset.ai/api-reference/errors#internal-server-error",
  },
};

const LEVELS = ["error", "warn", "log", "info", "debug"] as const;

/** Everything written to the console while `run` runs, as text. */
const captureConsole = async (run: () => Promise<unknown>) => {
  const spies = LEVELS.map((level) =>
    vi.spyOn(console, level).mockImplementation(() => undefined),
  );
  await run();
  const lines = spies.flatMap((spy) =>
    spy.mock.calls.map((args) =>
      args.map((a) => inspect(a, { depth: 10 })).join(" "),
    ),
  );
  for (const spy of spies) spy.mockRestore();
  return lines;
};

const unknownErrorRequest = (region: Region) =>
  new Request("http://localhost:3000/api/v1/namespace/nsA/ingest-jobs", {
    method: "POST",
    headers: {
      authorization: `Bearer ${KEYS[region]}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      name: BODY_MARKER,
      payload: { type: "TEXT", text: fake.UNKNOWN_ERROR_TEXT },
    }),
  });

describe("request error logs", () => {
  afterEach(() => {
    unmockBoundary();
    fake.resetState();
    vi.restoreAllMocks();
  });

  it("EU: logs the error type and IDs only, answers the generic 500", async () => {
    const b = await loadBoundary("eu");
    let response: Response | undefined;
    const lines = await captureConsole(async () => {
      response = await b.handleRest(unknownErrorRequest("eu"));
    });

    expect(response?.status).toBe(500);
    expect(await response?.json()).toEqual(GENERIC_500);
    // logRequestError, then handleApiError (as legacy)
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("API request failed");
    expect(lines[0]).toContain("cpro1");
    for (const line of lines) {
      expect(line).not.toContain(fake.LEAK_MARKER);
      expect(line).not.toContain(BODY_MARKER);
    }
  });

  it("EU: RPC errors are redacted the same way", async () => {
    const b = await loadBoundary("eu");
    let failure: unknown;
    const lines = await captureConsole(async () => {
      failure = await b
        .rpcClient(fake.sessionCookie("member"))
        .public.ingestJobs.create({
          namespaceId: "ns_nsA",
          name: BODY_MARKER,
          payload: { type: "TEXT", text: fake.UNKNOWN_ERROR_TEXT },
        })
        .catch((error: unknown) => error);
    });

    expect(failure).toMatchObject({ status: 500 });
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).not.toContain(fake.LEAK_MARKER);
      expect(line).not.toContain(BODY_MARKER);
    }
  });

  it.each(["us", "eu"] as const)(
    "%s: RPC failures answered with a 4xx are not logged (as the previous dashboard route)",
    async (region) => {
      const b = await loadBoundary(region);
      let failure: unknown;
      const lines = await captureConsole(async () => {
        failure = await b
          .rpcClient(fake.sessionCookie("member"))
          .public.documents.list({ namespaceId: "ns_missing" })
          .catch((error: unknown) => error);
      });

      expect(failure).toMatchObject({ status: 404 });
      expect(lines).toEqual([]);
    },
  );

  it("REST failures answered with a 4xx are still logged (as legacy)", async () => {
    const b = await loadBoundary("us");
    let response: Response | undefined;
    const lines = await captureConsole(async () => {
      response = await b.handleRest(
        new Request("http://localhost:3000/api/v1/namespace"),
      );
    });

    expect(response?.status).toBe(401);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("API error occurred");
  });

  it("EU: logs exactly the error type, the organization and the route", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const b = await loadBoundary("eu");

    await b.handleRest(unknownErrorRequest("eu"));

    // logRequestError, then handleApiError (as legacy withApiHandler)
    expect(consoleError.mock.calls).toEqual([
      [
        "API request failed",
        {
          error: { name: "Error" },
          context: {
            organizationId: "cpro1",
            routeName: "POST /v1/namespace/[namespaceId]/ingest-jobs",
          },
        },
      ],
      ["API error occurred", { error: { name: "Error" } }],
    ]);
  });

  it("US: logs the error, then its message (as legacy withApiHandler)", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const b = await loadBoundary("us");

    await b.handleRest(unknownErrorRequest("us"));

    const message = `database exploded: ${fake.LEAK_MARKER}`;
    expect(consoleError.mock.calls).toEqual([
      [expect.objectContaining({ name: "Error", message })],
      ["API error occurred", message],
    ]);
  });

  it("US: logs the error itself, still answers the generic 500", async () => {
    const b = await loadBoundary("us");
    let response: Response | undefined;
    const lines = await captureConsole(async () => {
      response = await b.handleRest(unknownErrorRequest("us"));
    });

    expect(response?.status).toBe(500);
    const body = await response?.text();
    expect(JSON.parse(body ?? "")).toEqual(GENERIC_500);
    expect(body).not.toContain(fake.LEAK_MARKER);
    expect(lines.join("\n")).toContain(fake.LEAK_MARKER);
  });
});
