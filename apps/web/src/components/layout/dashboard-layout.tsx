import type { ReactNode } from "react";
import { AppSidebar } from "@/components/app-sidebar";
import { ModalProvider } from "@/components/modals";

import { SidebarInset, SidebarProvider } from "@agentset/ui/sidebar";

/** The dashboard's frame: the sidebar and the welcome modal. */
export function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <ModalProvider>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>{children}</SidebarInset>
      </SidebarProvider>
    </ModalProvider>
  );
}
