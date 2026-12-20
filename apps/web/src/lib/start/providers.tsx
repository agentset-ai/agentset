import type { ReactNode } from "react";
import { NavigationProgressProvider } from "@/lib/navigation/progress";

import { Toaster } from "@agentset/ui/sonner";
import { ThemeProvider } from "@agentset/ui/theme-provider";
import { TooltipProvider } from "@agentset/ui/tooltip";

/**
 * The providers of every Start page: src/app/providers.tsx without the query
 * and oRPC clients, which arrive with the dashboard (L3-07, L3-08).
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem={false}
      disableTransitionOnChange
    >
      <NavigationProgressProvider
        height="4px"
        color="var(--primary)"
        options={{ showSpinner: false }}
        shallowRouting
      >
        <TooltipProvider>{children}</TooltipProvider>
      </NavigationProgressProvider>

      <Toaster />
    </ThemeProvider>
  );
}
