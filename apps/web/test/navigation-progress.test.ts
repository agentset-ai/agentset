import { describe, expect, it } from "vitest";

describe("progressFor", () => {
  const current = new URL("http://app.localhost/acme/billing?tab=usage");

  it("starts for a different URL", async () => {
    const { progressFor } = await import("@/lib/navigation/progress");
    expect(progressFor({ kind: "push", href: "/acme" }, current, true)).toBe(
      "start",
    );
    expect(
      progressFor({ kind: "replace", href: "?tab=invoices" }, current, true),
    ).toBe("start");
  });

  it("skips or blips for the same URL", async () => {
    const { progressFor } = await import("@/lib/navigation/progress");
    const same = { kind: "push", href: "/acme/billing?tab=usage" } as const;
    expect(progressFor(same, current, true)).toBe("none");
    expect(progressFor(same, current, false)).toBe("blip");
  });

  it("blips for history moves and refresh", async () => {
    const { progressFor } = await import("@/lib/navigation/progress");
    for (const kind of ["back", "forward", "refresh"] as const) {
      expect(progressFor({ kind }, current, true)).toBe("blip");
    }
  });
});
