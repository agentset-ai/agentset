import { HostingChatProvider } from "@/components/chat/chat-providers";
import { HostingProvider } from "@/contexts/hosting-context";
import Header from "@/features/hosting-site/components/header";
import { constructHead } from "@/lib/seo";
import { createFileRoute, Outlet } from "@tanstack/react-router";

/**
 * The chat and search pages: the hosting's header and metadata, and the
 * chat the header resets.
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
  if (hostingPage.status !== "ok") return null;

  return (
    <HostingProvider hosting={hostingPage.hosting}>
      <HostingChatProvider>
        <div>
          <Header />
          <Outlet />
        </div>
      </HostingChatProvider>
    </HostingProvider>
  );
}
