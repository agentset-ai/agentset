import { z } from "zod/v4";

import { prefixId } from "@agentset/utils";

import { AgentsetApiError } from "../../errors";
import { internal, internalUser, sessionUser } from "../../orpc/internal";
import { hasRole } from "../../orpc/middleware/role";
import { startOrganizationDeletion } from "../../services/organizations/delete";
import { getOrganizationForMember } from "../../services/organizations/get";
import { listUserOrganizations } from "../../services/organizations/list";
import { listMembersAndInvitations } from "../../services/organizations/members";

/** I1: the user's ACTIVE organizations (the org switcher). */
const list = internalUser.handler(async ({ context }) => {
  const organizations = await listUserOrganizations({
    userId: sessionUser(context).id,
  });
  return organizations.map(({ namespaces, ...organization }) => ({
    ...organization,
    namespaces: namespaces.map((namespace) => ({
      ...namespace,
      id: prefixId(namespace.id, "ns_"),
    })),
  }));
});

/**
 * I2: the organization of the URL's slug, with the user's own membership
 * and role flags; not a member → 404.
 */
const getBySlug = internal
  .meta({ scope: "organizationSlug" })
  .input(z.object({ orgSlug: z.string() }))
  .handler(async ({ context }) => {
    const organization = await getOrganizationForMember({
      organizationId: context.organization.id,
      userId: sessionUser(context).id,
    });
    if (!organization) {
      throw new AgentsetApiError({
        code: "not_found",
        message: "Organization not found",
      });
    }
    const role = context.role ?? "member";
    return {
      ...organization,
      isAdmin: hasRole(role, "admin"),
      isOwner: role === "owner",
      currentMemberId: organization.members[0]?.id,
    };
  });

/** I3: members and pending invitations (the team page). */
const members = internal.handler(({ context }) =>
  listMembersAndInvitations({ organizationId: context.organization.id }),
);

/** I4: starts the deletion (400 while one runs). */
const del = internal.meta({ minRole: "admin" }).handler(async ({ context }) => {
  await startOrganizationDeletion({ organizationId: context.organization.id });
  return { success: true as const };
});

export const organizations = { list, getBySlug, members, delete: del };
