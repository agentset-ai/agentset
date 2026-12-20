import type { Metadata } from "next";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { HostingProvider } from "@/contexts/hosting-context";
import Header from "@/features/hosting-site/components/header";
import { HostingLoginPage } from "@/features/hosting-site/components/login-page";
import NotAllowed from "@/features/hosting-site/components/not-allowed-page";
import { toPublicHosting } from "@/features/hosting-site/lib/public-hosting";
import { getSessionForHost } from "@/lib/auth";
import { HOSTING_PREFIX } from "@/lib/constants";
import { constructMetadata } from "@/lib/metadata";
import { isAppHost } from "@/lib/session-host";

import { normalizeHost } from "@agentset/api/hosting/normalize-host";
import {
  findHostingPage,
  getHostingPageAccess,
} from "@agentset/api/hosting/page";

// The proxy routes from the Redis cache; what the page shows is decided
// again from the hosting as stored now, so a cache that missed an update
// never opens a protected hosting
const getHostingPage = cache(async (id: string) => {
  const hosting = await findHostingPage({ mode: "id", value: id });
  if (!hosting) return null;

  const headersList = await headers();
  const host = headersList.get("host");
  const access = await getHostingPageAccess(hosting, async () => {
    const session = await getSessionForHost(headersList, host);
    return session?.user ?? null;
  });

  // `/a/<slug>` on an app host; otherwise the hosting's custom domain
  const pathMode = isAppHost(normalizeHost(host ?? ""));
  return { hosting, access, pathMode };
});

export async function generateMetadata({
  params,
}: LayoutProps<"/[hostingId]">): Promise<Metadata> {
  const { hostingId } = await params;
  const page = await getHostingPage(hostingId);

  if (!page) return {};
  // as the login and not-allowed pages
  if (page.access === "login") return { title: "Login" };
  if (page.access === "not-allowed") return {};

  const { hosting } = page;
  return constructMetadata({
    title:
      hosting.ogTitle || hosting.title || hosting.namespace.organization.name,
    description: hosting.ogDescription || undefined,
    image: hosting.ogImage || hosting.logo || undefined,
    icons: hosting.logo
      ? [
          {
            rel: "icon",
            url: hosting.logo,
          },
        ]
      : undefined,
  });
}

export default async function CustomDomainLayout({
  params,
  children,
}: LayoutProps<"/[hostingId]">) {
  const { hostingId } = await params;
  const page = await getHostingPage(hostingId);

  if (!page) notFound();

  const { hosting, access, pathMode } = page;
  if (access === "login") {
    // the proxy's login redirect; on a custom domain the login page renders
    // here, since its `/login` redirects home while the cache says public
    if (pathMode && hosting.slug) {
      redirect(
        `/login?r=${encodeURIComponent(`${HOSTING_PREFIX}${hosting.slug}`)}`,
      );
    }
    return <HostingLoginPage />;
  }
  if (access === "not-allowed") return <NotAllowed />;

  return (
    <HostingProvider hosting={toPublicHosting(hosting)}>
      <div>
        <Header />
        {children}
      </div>
    </HostingProvider>
  );
}
