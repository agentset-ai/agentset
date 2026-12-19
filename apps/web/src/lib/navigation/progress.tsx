"use client";

/**
 * Top progress bar for client navigations, on @bprogress/react. It starts on
 * same-origin anchor clicks (`useAnchorProgress`) and on the adapter's
 * navigation events, and stops when the pathname or query changes. Router
 * agnostic: it reads the location through `@/lib/navigation`.
 *
 * Mirrors what @bprogress/next's ProgressProvider + useRouter did.
 */
import type {
  ProgressProviderProps,
  RouterProgressProps,
} from "@bprogress/react";
import { useEffect } from "react";
import { usePathname, useSearchParams } from "@/lib/navigation";
import {
  ProgressProvider,
  useAnchorProgress,
  useProgress,
  withMemo,
  withSuspense,
} from "@bprogress/react";

import type { NavigationStart } from "./types";
import { onNavigationStart } from "./events";

const sameUrl = (a: URL, b: URL) =>
  a.protocol === b.protocol &&
  a.host === b.host &&
  a.pathname === b.pathname &&
  a.search === b.search;

/**
 * What a router navigation does to the bar: nothing (same URL), start (the
 * route change stops it), or a blip (start, then stop after `delay`, for
 * history moves, refreshes and same-URL pushes that do not change route).
 */
export const progressFor = (
  event: NavigationStart,
  current: URL,
  disableSameURL: boolean,
): "none" | "start" | "blip" => {
  if (event.href === undefined) return "blip";
  const same = sameUrl(new URL(event.href, current), current);
  if (same) return disableSameURL ? "none" : "blip";
  return "start";
};

function RouterProgressEvents(props: RouterProgressProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  useAnchorProgress(props, [pathname, searchParams]);

  const { start, stop, disableSameURL, startPosition, delay, stopDelay } =
    useProgress();

  useEffect(
    () =>
      onNavigationStart((event) => {
        const action = progressFor(
          event,
          new URL(window.location.href),
          disableSameURL,
        );
        if (action === "none") return;
        start(startPosition, delay);
        if (action === "blip") setTimeout(() => stop(stopDelay), delay);
      }),
    [start, stop, disableSameURL, startPosition, delay, stopDelay],
  );

  return null;
}

const RouterProgress = withSuspense(withMemo(RouterProgressEvents));

export function NavigationProgressProvider({
  children,
  shallowRouting,
  disableSameURL,
  startPosition,
  delay,
  stopDelay,
  ...provider
}: ProgressProviderProps) {
  const routing = {
    shallowRouting,
    disableSameURL,
    startPosition,
    delay,
    stopDelay,
  };

  return (
    <ProgressProvider {...provider} {...routing}>
      <RouterProgress {...routing} />
      {children}
    </ProgressProvider>
  );
}
