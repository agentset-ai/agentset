"use client";

import { NavigationProgressProvider } from "@/lib/navigation/progress";
import { ORPCProvider } from "@/lib/orpc-provider";
import { getQueryClient } from "@/lib/query-client";
import { QueryClientProvider } from "@tanstack/react-query";

import { Toaster } from "@agentset/ui/sonner";
import { ThemeProvider } from "@agentset/ui/theme-provider";
import { TooltipProvider } from "@agentset/ui/tooltip";

export default function Providers({ children }: { children: React.ReactNode }) {
  const queryClient = getQueryClient();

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
        <QueryClientProvider client={queryClient}>
          <ORPCProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </ORPCProvider>
        </QueryClientProvider>
      </NavigationProgressProvider>

      <Toaster />
    </ThemeProvider>
  );
}
