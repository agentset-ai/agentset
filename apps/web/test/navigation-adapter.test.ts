import type {
  NavigationAdapter,
  NavigationStart,
  Router,
} from "@/lib/navigation/types";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const log: string[] = [];
const method = (name: string) => vi.fn(() => void log.push(`next:${name}`));
const nextRouter = {
  push: method("push"),
  replace: method("replace"),
  prefetch: method("prefetch"),
  back: method("back"),
  forward: method("forward"),
  refresh: method("refresh"),
};

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRouter: () => nextRouter,
}));

const renderRouter = async () => {
  const { useRouter } = await import("@/lib/navigation");
  const routers: Router[] = [];
  const Probe = ({ onRender }: { onRender: (router: Router) => void }) => {
    onRender(useRouter());
    return null;
  };
  renderToStaticMarkup(
    React.createElement(Probe, { onRender: (router) => routers.push(router) }),
  );
  return routers[0]!;
};

afterEach(() => {
  vi.clearAllMocks();
  log.length = 0;
});

describe("navigation adapter (next)", () => {
  it("implements the adapter contract", async () => {
    const nav = await import("@/lib/navigation");
    nav satisfies NavigationAdapter;
    for (const key of [
      "Link",
      "useRouter",
      "usePathname",
      "useSearchParams",
      "useParams",
      "useSelectedLayoutSegment",
      "redirect",
      "notFound",
    ] as const) {
      expect(nav[key], key).toBeDefined();
    }
  });

  it("emits a navigation start before delegating to the Next router", async () => {
    const { onNavigationStart } = await import("@/lib/navigation/events");
    const router = await renderRouter();
    const seen: NavigationStart[] = [];
    const off = onNavigationStart((event) => {
      seen.push(event);
      log.push(`emit:${event.kind}`);
    });

    router.push("/acme/billing", { scroll: false });
    router.replace("/acme");
    router.back();
    router.forward();
    router.refresh();
    off();
    router.push("/after-unsubscribe");

    expect(seen).toEqual([
      { kind: "push", href: "/acme/billing" },
      { kind: "replace", href: "/acme" },
      { kind: "back" },
      { kind: "forward" },
      { kind: "refresh" },
    ]);
    expect(log).toEqual([
      "emit:push",
      "next:push",
      "emit:replace",
      "next:replace",
      "emit:back",
      "next:back",
      "emit:forward",
      "next:forward",
      "emit:refresh",
      "next:refresh",
      "next:push",
    ]);
    expect(nextRouter.push).toHaveBeenNthCalledWith(1, "/acme/billing", {
      scroll: false,
    });
    expect(nextRouter.replace).toHaveBeenCalledWith("/acme", undefined);
    expect(nextRouter.back).toHaveBeenCalledOnce();
    expect(nextRouter.forward).toHaveBeenCalledOnce();
    expect(nextRouter.refresh).toHaveBeenCalledOnce();
  });

  it("prefetches without starting the progress bar", async () => {
    const { onNavigationStart } = await import("@/lib/navigation/events");
    const router = await renderRouter();
    const listener = vi.fn();
    const off = onNavigationStart(listener);
    router.prefetch("/acme/team");
    off();
    expect(listener).not.toHaveBeenCalled();
    expect(nextRouter.prefetch).toHaveBeenCalledWith("/acme/team");
  });
});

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
