import { InvitationLoading } from "@/features/invitations/components/invitation-loading";
import { InvitationPage } from "@/features/invitations/components/invitation-page";
import { getInvitationPage } from "@/lib/start/invitation.functions";
import { createFileRoute, redirect } from "@tanstack/react-router";

/**
 * An organization invitation (F4): a visitor without an app session signs
 * in first and comes back (`/login?r=`).
 */
export const Route = createFileRoute("/invitation/$id")({
  loader: async ({ params }) => {
    const page = await getInvitationPage({ data: { id: params.id } });
    if (page.status === "login") {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- the router catches its own redirects
      throw redirect({
        href: `/login?r=${encodeURIComponent(`/invitation/${params.id}`)}`,
      });
    }
    return page.invitation;
  },
  headers: () => ({ "Cache-Control": "private, no-store" }),
  pendingComponent: InvitationLoading,
  component: InvitationRoute,
});

function InvitationRoute() {
  return <InvitationPage invitation={Route.useLoaderData()} />;
}
