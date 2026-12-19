"use client";

/**
 * Navigation adapter, Next implementation of ./types.ts. Components, hooks
 * and features import navigation from `@/lib/navigation` only; this is the
 * one file outside src/app that may import `next/*` (lint-enforced). The
 * TanStack Start build points the same specifier at ./tanstack.ts (P3).
 *
 * A client module: server components (src/app route files) import
 * `redirect` / `notFound` from next/navigation themselves; through here only
 * `Link` works on the server.
 */
import { useMemo } from "react";
import NextLink from "next/link";
import { useRouter as useNextRouter } from "next/navigation";

import type { NavigationAdapter, Router } from "./types";
import { emitNavigationStart } from "./events";

export type {
  LinkProps,
  NavigateOptions,
  Params,
  ReadonlySearchParams,
  Router,
} from "./types";

export const Link: NavigationAdapter["Link"] = NextLink;

export {
  notFound,
  redirect,
  useParams,
  usePathname,
  useSearchParams,
  useSelectedLayoutSegment,
} from "next/navigation";

/** Next's router; navigations report to the progress bar first. */
export const useRouter = (): Router => {
  const router = useNextRouter();

  return useMemo<Router>(
    () => ({
      push: (href, options) => {
        emitNavigationStart({ kind: "push", href });
        router.push(href, options);
      },
      replace: (href, options) => {
        emitNavigationStart({ kind: "replace", href });
        router.replace(href, options);
      },
      prefetch: (href) => {
        router.prefetch(href);
      },
      back: () => {
        emitNavigationStart({ kind: "back" });
        router.back();
      },
      forward: () => {
        emitNavigationStart({ kind: "forward" });
        router.forward();
      },
      refresh: () => {
        emitNavigationStart({ kind: "refresh" });
        router.refresh();
      },
    }),
    [router],
  );
};
