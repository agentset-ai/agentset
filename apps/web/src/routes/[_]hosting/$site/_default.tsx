import { HostingChatProvider } from "@/components/chat/chat-providers";
import { HostingProvider } from "@/contexts/hosting-context";
import Header from "@/features/hosting-site/components/header";
import { useSelectedLayoutSegment } from "@/lib/navigation";
import { constructHead } from "@/lib/seo";
import { createFileRoute, Outlet } from "@tanstack/react-router";

/**
 * The chat and search pages: the hosting's header and metadata, and the
 * chat the header resets. Each tab has its own chat, so the chat starts over
 * after a visit to Search.
 */
export const Route = createFileRoute("/_hosting/$site/_default")({
  head: ({ match }) => {
    const page = match.context.hostingPage;
    return page.status === "ok" ? constructHead(page.head) : {};
  },
  component: DefaultLayout,
});

function DefaultLayout() {
  const { hostingPage } = Route.useRouteContext();
  const tab = useSelectedLayoutSegment() ?? "chat";
  if (hostingPage.status !== "ok") return null;

  return (
    <HostingProvider hosting={hostingPage.hosting}>
      <HostingChatProvider key={tab}>
        <div>
          <Header />
          <Outlet />
        </div>
      </HostingChatProvider>
    </HostingProvider>
  );
}
