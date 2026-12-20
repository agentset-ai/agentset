"use client";

import { NavigationProgressProvider } from "@/lib/navigation/progress";
import { ORPCProvider } from "@/lib/orpc-provider";
import { TRPCReactProvider } from "@/trpc/react";

import { Toaster } from "@agentset/ui/sonner";
import { ThemeProvider } from "@agentset/ui/theme-provider";
import { TooltipProvider } from "@agentset/ui/tooltip";

export default function Providers({ children }: { children: React.ReactNode }) {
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
        <TRPCReactProvider>
          <ORPCProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </ORPCProvider>
        </TRPCReactProvider>
      </NavigationProgressProvider>

      <Toaster />
    </ThemeProvider>
  );
}
