/**
 * The TanStack implementation of the navigation adapter (P3), on a router
 * with the Start host rewrite: hrefs and pathnames are public on custom
 * domains and on `/a/<slug>` paths.
 */
import type {
  NavigationAdapter,
  NavigationStart,
  Router,
} from "@/lib/navigation/types";
import * as React from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockWebEnv } from "../helpers/env";

const load = async (origin: string, path: string) => {
  vi.resetModules();
  vi.stubEnv("PORT", "3000");
  mockWebEnv(() => ({
    env: {
      NEXT_PUBLIC_APP_NAME: "Agentset",
      NEXT_PUBLIC_APP_SHORT_DOMAIN: "agentset.ai",
      NEXT_PUBLIC_VERCEL_ENV: "production",
    },
  }));
  const nav = await import("@/lib/navigation/tanstack");
  const { onNavigationStart } = await import("@/lib/navigation/events");
  const { hostRewrite } = await import("@/lib/host-rewrite");
  const {
    createMemoryHistory,
    createRootRoute,
    createRoute,
    createRouter,
    Outlet,
    RouterProvider,
  } = await import("@tanstack/react-router");

  const seen: Record<string, unknown> = {};
  let router: Router | undefined;
  const Probe = ({ name }: { name: string }) => {
    seen[`${name}:pathname`] = nav.usePathname();
    seen[`${name}:q`] = nav.useSearchParams().get("q");
    seen[`${name}:segment`] = nav.useSelectedLayoutSegment();
    seen[`${name}:params`] = nav.useParams();
    router = nav.useRouter();
    return null;
  };

  const root = createRootRoute({
    component: () => React.createElement(Outlet),
  });
  const site = createRoute({
    getParentRoute: () => root,
    path: "/_hosting/$site",
    component: () =>
      React.createElement(
        React.Fragment,
        null,
        React.createElement(Probe, { name: "layout" }),
        React.createElement(nav.Link, { href: "/search" }, "domain"),
        React.createElement(nav.Link, { href: "/a/docs/search" }, "path"),
        React.createElement(
          nav.Link,
          { href: "https://example.com/x", prefetch: false },
          "external",
        ),
        React.createElement(Outlet),
      ),
  });
  const index = createRoute({
    getParentRoute: () => site,
    path: "/",
    component: () => React.createElement(Probe, { name: "page" }),
  });
  const search = createRoute({
    getParentRoute: () => site,
    path: "/search",
    component: () => React.createElement(Probe, { name: "page" }),
  });
  const tanstackRouter = createRouter({
    routeTree: root.addChildren([site.addChildren([index, search])]),
    history: createMemoryHistory({ initialEntries: [path] }),
    rewrite: hostRewrite,
    origin,
  });
  await tanstackRouter.load();

  const render = () =>
    renderToString(
      React.createElement(RouterProvider, { router: tanstackRouter }),
    );
  const html = render();
  return {
    nav,
    html,
    seen,
    render,
    router: () => router!,
    tanstackRouter,
    onNavigationStart,
  };
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("@/env.client");
  vi.doUnmock("@/env.server");
});

describe("navigation adapter (tanstack)", () => {
  it("implements the adapter contract", async () => {
    const { nav } = await load("https://docs.acme.com", "/");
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

  it("reads the public location on a custom domain", async () => {
    const { seen, html } = await load(
      "https://docs.acme.com",
      "/search?q=pricing",
    );

    expect(seen).toMatchObject({
      "layout:pathname": "/search",
      "page:pathname": "/search",
      "layout:q": "pricing",
      "layout:segment": "search",
      "page:segment": null,
      "layout:params": { site: "d.docs.acme.com" },
    });
    expect(html).toContain('href="/search"');
  });

  it("reads the public location on /a/<slug>", async () => {
    const { seen, html } = await load("https://app.agentset.ai", "/a/docs");

    expect(seen).toMatchObject({
      "layout:pathname": "/a/docs",
      "layout:segment": null,
      "layout:q": null,
      "layout:params": { site: "s.docs" },
    });
    expect(html).toContain('href="/a/docs/search"');
  });

  it("renders external hrefs as plain anchors", async () => {
    const { html } = await load("https://docs.acme.com", "/");

    expect(html).toContain('href="https://example.com/x"');
  });

  it("navigates to public hrefs and reports the navigation first", async () => {
    const { router, tanstackRouter, onNavigationStart } = await load(
      "https://app.agentset.ai",
      "/a/docs",
    );
    const navigate = vi
      .spyOn(tanstackRouter, "navigate")
      .mockResolvedValue(undefined);
    const events: NavigationStart[] = [];
    const stop = onNavigationStart((event) => {
      // reported before the router navigates
      expect(navigate).toHaveBeenCalledTimes(events.length);
      events.push(event);
    });

    router().push("/a/docs/search?q=1");
    router().replace("/a/docs", { scroll: false });
    stop();

    expect(events).toEqual([
      { kind: "push", href: "/a/docs/search?q=1" },
      { kind: "replace", href: "/a/docs" },
    ]);
    expect(navigate.mock.calls).toEqual([
      [{ href: "/a/docs/search?q=1", resetScroll: undefined }],
      [{ href: "/a/docs", replace: true, resetScroll: false }],
    ]);
    // the router maps a public href to the internal route; a trailing
    // slash is dropped, as Next does
    const built = (href: string) =>
      tanstackRouter.buildLocation({ href } as never);
    expect(built("/a/docs/search?q=1")).toMatchObject({
      pathname: "/_hosting/s.docs/search",
      publicHref: "/a/docs/search?q=1",
    });
    expect(built("/a/docs/")).toMatchObject({
      pathname: "/_hosting/s.docs",
      publicHref: "/a/docs",
    });
  });

  it("throws the router's redirect, and the root's not-found", async () => {
    const { nav } = await load("https://docs.acme.com", "/");
    const { isRedirect, isNotFound, rootRouteId } =
      await import("@tanstack/react-router");

    let thrown: unknown;
    try {
      nav.redirect("/login");
    } catch (error) {
      thrown = error;
    }
    expect(isRedirect(thrown)).toBe(true);

    try {
      nav.notFound();
    } catch (error) {
      thrown = error;
    }
    expect(isNotFound(thrown)).toBe(true);
    // Next's only not-found page is the root's (app/not-found.tsx)
    expect(thrown).toMatchObject({ routeId: rootRouteId });
  });
});
