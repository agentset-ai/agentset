import { returnPath } from "@/lib/return-path";
import { describe, expect, it } from "vitest";

const ORIGIN = "https://app.agentset.ai";

describe("returnPath", () => {
  it.each([
    ["/", "/"],
    ["/acme", "/acme"],
    ["/acme/settings?tab=team#members", "/acme/settings?tab=team#members"],
    ["/invitation/abc", "/invitation/abc"],
    ["/a/docs/search?q=x%20y", "/a/docs/search?q=x%20y"],
    ["/acme/./team/../settings", "/acme/settings"],
  ])("keeps %s", (value, expected) => {
    expect(returnPath(value, ORIGIN)).toBe(expected);
  });

  it.each([
    null,
    "",
    "acme",
    "https://elsewhere.example/x",
    "//elsewhere.example/x",
    "/\\elsewhere.example/x",
    "/\t/elsewhere.example/x",
    "/\n/elsewhere.example",
    "/.//elsewhere.example",
    "/a/..//elsewhere.example",
    "/%2e//elsewhere.example",
    "/%2e%2e//elsewhere.example",
    "/./\\elsewhere.example",
    "/./\\\\elsewhere.example",
    "javascript:alert(1)",
  ])("answers / for %j", (value) => {
    expect(returnPath(value, ORIGIN)).toBe("/");
  });
});
