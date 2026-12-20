/**
 * Navigation adapter, TanStack Router implementation of ./types.ts.
 * Components, hooks and features import navigation from `@/lib/navigation`
 * only, never a router directly.
 *
 * Hrefs and pathnames are public, as the browser shows them (`/a/<slug>/x`,
 * or `/x` on a custom domain); the router's host rewrite maps them to the
 * internal route tree (src/lib/host-rewrite.ts).
 */
import type { ComponentProps, ReactNode } from "react";
import { useMemo } from "react";
import {
  rootRouteId,
  Link as RouterLink,
  notFound as routerNotFound,
  redirect as routerRedirect,
  useChildMatches,
  useLocation,
  useMatch,
  useParams as useRouterParams,
  useRouter as useTanStackRouter,
} from "@tanstack/react-router";

import type {
  LinkProps,
  NavigationAdapter,
  Params,
  ReadonlySearchParams,
  Router,
} from "./types";
import { emitNavigationStart } from "./events";

export type {
  LinkProps,
  NavigateOptions,
  Params,
  ReadonlySearchParams,
  Router,
} from "./types";

// the router's Link and navigation take a public `href` in place of `to`
// (its rewrite maps it); the route-typed options require `to`
const HrefLink = RouterLink as unknown as (
  props: Omit<ComponentProps<"a">, "href"> & {
    href: string;
    replace?: boolean;
    resetScroll?: boolean;
    preload?: false;
    ref?: LinkProps["ref"];
  },
) => ReactNode;
type HrefOptions = { href: string; replace?: boolean; resetScroll?: boolean };

/** Hrefs the router doesn't navigate: other origins, schemes, fragments. */
const isExternal = (href: string) =>
  /^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(href);

export const Link: NavigationAdapter["Link"] = ({
  href,
  prefetch,
  replace,
  scroll,
  ref,
  children,
  ...props
}) => {
  if (isExternal(href)) {
    return (
      <a href={href} ref={ref} {...props}>
        {children}
      </a>
    );
  }
  return (
    <HrefLink
      {...props}
      href={href}
      replace={replace}
      resetScroll={scroll}
      // Next's null / true prefetch; the router defaults to "intent"
      preload={prefetch === false ? false : undefined}
      ref={ref}
    >
      {children}
    </HrefLink>
  );
};

const publicUrl = (publicHref: string) =>
  new URL(publicHref, "http://localhost");

/** The public pathname, as Next's usePathname. */
export const usePathname = () =>
  useLocation({
    select: (location) => publicUrl(location.publicHref).pathname,
  });

export const useSearchParams = (): ReadonlySearchParams => {
  const search = useLocation({ select: (location) => location.searchStr });
  return useMemo(() => new URLSearchParams(search), [search]);
};

/** Every param of the current match (non-strict). */
export const useParams = <T extends Params = Params>(): T => {
  const params: object = useRouterParams({ strict: false });
  return params as T;
};

/**
 * The first path segment below the route that renders the caller, or null
 * on its index.
 */
export const useSelectedLayoutSegment = () => {
  const own = useMatch({ strict: false, select: (match) => match.pathname });
  const leaf = useChildMatches({
    select: (matches) => matches.at(-1)?.pathname,
  });
  if (!leaf?.startsWith(own)) return null;
  return leaf.slice(own.length).split("/").find(Boolean) ?? null;
};

/** The router's navigation; navigations report to the progress bar first. */
export const useRouter = (): Router => {
  const router = useTanStackRouter();

  return useMemo<Router>(() => {
    const navigate = (options: HrefOptions) =>
      void router.navigate(options as Parameters<typeof router.navigate>[0]);

    return {
      push: (href, options) => {
        emitNavigationStart({ kind: "push", href });
        if (isExternal(href)) return window.location.assign(href);
        navigate({ href, resetScroll: options?.scroll });
      },
      replace: (href, options) => {
        emitNavigationStart({ kind: "replace", href });
        if (isExternal(href)) return window.location.replace(href);
        navigate({ href, replace: true, resetScroll: options?.scroll });
      },
      prefetch: (href) => {
        if (isExternal(href)) return;
        router
          .preloadRoute({ href } as Parameters<typeof router.preloadRoute>[0])
          .catch(() => undefined);
      },
      back: () => {
        emitNavigationStart({ kind: "back" });
        window.history.back();
      },
      forward: () => {
        emitNavigationStart({ kind: "forward" });
        window.history.forward();
      },
      refresh: () => {
        emitNavigationStart({ kind: "refresh" });
        void router.invalidate();
      },
    };
  }, [router]);
};

export const redirect = (href: string): never => {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
  throw routerRedirect({ href });
};

/**
 * The app's 404 page, as Next's only not-found boundary (app/not-found.tsx):
 * the root's, whichever route renders the caller. Without a route id the
 * caller's route would take it, and it has no not-found page of its own.
 */
export const notFound = (): never => {
  // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own not-found
  throw routerNotFound({ routeId: rootRouteId });
};
