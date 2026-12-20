import type { ComponentProps } from "react";
import { AlertCircleIcon } from "lucide-react";

import { InvitationCard } from "./invitation-card";
import { InvitationStatus } from "./invitation-status";

export type InvitationData = ComponentProps<
  typeof InvitationCard
>["invitation"];

/**
 * `/invitation/<id>` for a signed-in user: the invitation, or an error when
 * it is unknown or not theirs (`invitation: null`).
 */
export function InvitationPage({
  invitation,
}: {
  invitation: InvitationData | null;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 dark:bg-background">
      {invitation ? (
        <InvitationCard invitation={invitation} />
      ) : (
        <InvitationStatus
          icon={AlertCircleIcon}
          iconContainerClassName="bg-red-100"
          iconClassName="text-red-600"
          title="Invitation Error"
          description="The invitation you're trying to access is either invalid or you don't have the correct permissions. Please check your email for a valid invitation or contact the person who sent it."
        />
      )}
    </div>
  );
}
