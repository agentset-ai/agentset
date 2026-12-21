import type { ReactNode } from "react";
import { NavigationProgressProvider } from "@/lib/navigation/progress";
import { ORPCProvider } from "@/lib/orpc-provider";

import { Toaster } from "@agentset/ui/sonner";
import { ThemeProvider } from "@agentset/ui/theme-provider";
import { TooltipProvider } from "@agentset/ui/tooltip";

/**
 * The providers of every Start page: src/app/providers.tsx without its
 * QueryClientProvider. The query client comes from the router context
 * (src/router.tsx).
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
        <ORPCProvider>
          <TooltipProvider>{children}</TooltipProvider>
        </ORPCProvider>
      </NavigationProgressProvider>

      <Toaster />
    </ThemeProvider>
  );
}
