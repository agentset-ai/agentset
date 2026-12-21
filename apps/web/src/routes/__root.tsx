/// <reference types="vite/client" />
import type { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { constructHead } from "@/lib/seo";
import { NotFound } from "@/lib/start/not-found";
import { Providers } from "@/lib/start/providers";
import fontsCss from "@/styles/fonts.css?url";
import appCss from "@/styles/globals.css?url";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
} from "@tanstack/react-router";

// the server function the CSRF e2e cases call, in e2e builds only
// (VITE_E2E=1): the build registers it only where it is imported
if (import.meta.env.VITE_E2E === "1") void import("@/lib/start/ping");

/** A hosting's chat and search pages bring their icons (its logo). */
const HOSTING_PAGES: string = "/_hosting/$site/_default";

/**
 * Document shell, with the body and providers of src/app/layout.tsx. The
 * head: what Next adds by itself (charset, viewport, the manifest link of
 * app/manifest.ts), then `constructMetadata()`'s defaults, which a route's
 * `head()` replaces tag by tag (src/lib/seo.ts).
 */
export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()(
  {
    head: ({ matches }) => {
      const defaults = constructHead();
      const ownIcons = matches.some((match) => match.routeId === HOSTING_PAGES);
      return {
        meta: [
          { charSet: "utf-8" },
          { name: "viewport", content: "width=device-width, initial-scale=1" },
          ...defaults.meta,
        ],
        links: [
          { rel: "stylesheet", href: appCss },
          { rel: "stylesheet", href: fontsCss },
          { rel: "manifest", href: "/manifest.webmanifest" },
          ...(ownIcons ? [] : defaults.links),
        ],
      };
    },
    shellComponent: RootDocument,
    component: Outlet,
    // the 404 of every path no route matches (bar a hosting's own) and of
    // the navigation adapter's notFound(), as Next's app/not-found.tsx: the
    // page alone, never inside a layout such as the dashboard's
    notFoundComponent: NotFound,
  },
);

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body className="font-inter-variable min-h-screen bg-background font-sans text-foreground antialiased">
        <Providers>{children}</Providers>
        <Scripts />
      </body>
    </html>
  );
}
