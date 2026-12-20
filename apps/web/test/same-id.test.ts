import { describe, expect, it } from "vitest";

import { sameId } from "@agentset/utils";

describe("sameId", () => {
  it.each([
    ["abc", "abc"],
    ["ns_abc", "abc"],
    ["abc", "ns_abc"],
    ["ns_abc", "ns_abc"],
    ["job_abc", "abc"],
    ["doc_abc", "doc_abc"],
  ])("matches %s and %s", (a, b) => {
    expect(sameId(a, b)).toBe(true);
  });

  it.each([
    ["abc", "abd"],
    ["ns_abc", "ns_abd"],
    // two different prefixes never name the same row
    ["ns_abc", "job_abc"],
    ["abc", "ns_ab"],
    ["", "ns_abc"],
  ])("does not match %s and %s", (a, b) => {
    expect(sameId(a, b)).toBe(false);
  });

  it("matches nothing when an id is missing", () => {
    expect(sameId(undefined, "abc")).toBe(false);
    expect(sameId("abc", null)).toBe(false);
    expect(sameId(null, null)).toBe(false);
    expect(sameId(undefined, undefined)).toBe(false);
  });
});
