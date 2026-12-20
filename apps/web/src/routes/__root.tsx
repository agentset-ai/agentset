/// <reference types="vite/client" />
import type { QueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { APP_NAME } from "@/lib/constants";
import { Providers } from "@/lib/start/providers";
import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  Scripts,
} from "@tanstack/react-router";

// the server function the CSRF e2e cases call; importing it registers it
import "@/lib/start/ping";

import fontsCss from "@/styles/fonts.css?url";
import appCss from "@/styles/globals.css?url";

/**
 * Document shell, with the body and providers of src/app/layout.tsx;
 * metadata arrives in L3-07.
 */
export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()(
  {
    head: () => ({
      meta: [
        { charSet: "utf-8" },
        { name: "viewport", content: "width=device-width, initial-scale=1" },
        { title: APP_NAME },
      ],
      links: [
        { rel: "stylesheet", href: appCss },
        { rel: "stylesheet", href: fontsCss },
      ],
    }),
    shellComponent: RootDocument,
    component: Outlet,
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
