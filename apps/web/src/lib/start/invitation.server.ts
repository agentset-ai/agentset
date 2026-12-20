/**
 * The invitation page on TanStack Start (the Next page's server part,
 * app/app.agentset.ai/invitation/[id]/page.tsx). Server-only: called from
 * the `getInvitationPage` server function.
 */
import type { InvitationData } from "@/features/invitations/components/invitation-page";
import { getRequestHeaders } from "@tanstack/react-start/server";

import { logError } from "@agentset/utils";

import { auth, getAppSession } from "../auth";

export type InvitationPageResult =
  | { status: "login" }
  // null: unknown, or not the user's
  | { status: "ok"; invitation: InvitationData | null };

export const loadInvitationPage = async (
  id: string,
): Promise<InvitationPageResult> => {
  const headers = getRequestHeaders();

  const session = await getAppSession(headers).catch((error: unknown) => {
    logError("Failed to load the session of an invitation", error);
    return null;
  });
  if (!session) return { status: "login" };

  const invitation = await auth.api
    .getInvitation({ headers, query: { id } })
    .catch(() => null);
  return { status: "ok", invitation };
};
