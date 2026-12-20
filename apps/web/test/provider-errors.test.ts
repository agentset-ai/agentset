import { afterEach, describe, expect, it, vi } from "vitest";

import { ProviderUnavailableError } from "@agentset/engine/errors";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("handleApiError", () => {
  it("returns unavailable providers as a bad request", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { handleApiError } = await import("@agentset/api/errors");

    expect(
      handleApiError(
        new ProviderUnavailableError(
          "This model isn't available in this region",
        ),
      ),
    ).toEqual({
      error: {
        code: "bad_request",
        message: "This model isn't available in this region",
        doc_url: "https://docs.agentset.ai/api-reference/errors#bad-request",
      },
      status: 400,
    });
  });

  it("keeps other errors as internal server errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { handleApiError } = await import("@agentset/api/errors");

    expect(handleApiError(new Error("boom"))).toMatchObject({
      error: { code: "internal_server_error" },
      status: 500,
    });
  });
});
