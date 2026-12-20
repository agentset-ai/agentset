import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { InvitationPage as InvitationView } from "@/features/invitations/components/invitation-page";
import { auth, getAppSession } from "@/lib/auth";

export default async function InvitationPage({
  params,
}: PageProps<"/app.agentset.ai/invitation/[id]">) {
  const [inviteId, allHeaders] = await Promise.all([
    params.then((p) => p.id),
    headers(),
  ]);

  const redirectUrl = `/login?r=/invitation/${inviteId}`;
  const session = await getAppSession(allHeaders).catch((e) => {
    console.error(e);
    redirect(redirectUrl);
  });

  if (!session) {
    redirect(redirectUrl);
  }

  const invitation = await auth.api
    .getInvitation({
      headers: allHeaders,
      query: {
        id: inviteId,
      },
    })
    .catch(() => null);

  return <InvitationView invitation={invitation} />;
}
