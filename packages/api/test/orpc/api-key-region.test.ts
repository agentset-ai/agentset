/**
 * API keys carry their region (`agentset_` US, `agentset_eu_` EU). The REST
 * boundary authenticates its own region's keys and turns the other region's
 * away with a 401 naming the right host, before any lookup. Ported from the
 * legacy `withApiHandler` tests when its last route went (L2-07).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Region } from "@agentset/test-utils/region";

import * as fake from "./fake";
import { loadBoundary, unmockBoundary } from "./harness";

const KEYS: Record<Region, string> = {
  us: "agentset_prokey",
  eu: "agentset_eu_prokey",
};
const OTHER: Record<Region, Region> = { us: "eu", eu: "us" };
const REGION_ERROR: Record<Region, string> = {
  us: "This API key belongs to the EU region; use https://api.eu.agentset.ai",
  eu: "This API key belongs to the US region; use https://api.agentset.ai",
};

// the fake namespaces embed with OpenAI, which EU output validation refuses
const listDocuments = (apiKey: string) =>
  new Request("https://api.example.test/v1/namespace/nsA/documents", {
    headers: { authorization: `Bearer ${apiKey}` },
  });

afterEach(() => {
  unmockBoundary();
  fake.resetState();
  vi.restoreAllMocks();
});

describe.each<Region>(["us", "eu"])("API key region on %s", (region) => {
  it("authenticates own-region keys", async () => {
    const b = await loadBoundary(region);

    const response = await b.handleRest(listDocuments(KEYS[region]));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true });
    expect(fake.state.apiKeyLookups).toEqual([KEYS[region]]);
  });

  it("rejects the other region's keys with a 401, before any lookup", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const b = await loadBoundary(region);

    const response = await b.handleRest(listDocuments(KEYS[OTHER[region]]));

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      success: false,
      error: {
        code: "unauthorized",
        message: REGION_ERROR[region],
        doc_url: "https://docs.agentset.ai/api-reference/errors#unauthorized",
      },
    });
    expect(fake.state.apiKeyLookups).toEqual([]);
    expect(fake.state.events).toEqual([]);
  });
});

it("keeps the US answer for unknown keys", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const b = await loadBoundary("us");

  const response = await b.handleRest(listDocuments("agentset_unknown"));

  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({
    success: false,
    error: { code: "unauthorized", message: "Unauthorized: Invalid API key." },
  });
  expect(fake.state.apiKeyLookups).toEqual(["agentset_unknown"]);
});
