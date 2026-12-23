import type { MemberRole } from "@agentset/api-contract";
import type { Namespace } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";
import { NamespaceStatus } from "@agentset/db/enums";

/** The organization fields both principals carry (the API key info's). */
const organizationColumns = {
  id: true,
  name: true,
  plan: true,
  apiRatelimit: true,
  searchLimit: true,
  searchUsage: true,
  totalPages: true,
  pagesLimit: true,
} as const;

/**
 * `member.role` as an organization role. Anything but an exact `owner` or
 * `admin` (the checks the dashboard routers make) is a plain member.
 */
export const toMemberRole = (role: string): MemberRole =>
  role === "owner" || role === "admin" ? role : "member";

/** The user's role in the organization, or null when not a member. */
export const getMembership = async ({
  organizationId,
  userId,
}: {
  organizationId: string;
  userId: string;
}) => {
  const member = await drizzleDb.query.member.findFirst({
    where: whereOf({ organizationId, userId }),
    columns: { role: true },
    with: { organization: { columns: organizationColumns } },
  });
  return member
    ? { organization: member.organization, role: toMemberRole(member.role) }
    : null;
};

/**
 * The organization of `slug` with the user's role there, or null when the
 * user is not a member (or no organization has the slug).
 */
export const getMembershipBySlug = async ({
  slug,
  userId,
}: {
  slug: string;
  userId: string;
}) => {
  const member = await drizzleDb.query.member.findFirst({
    where: whereOf({ userId, organization: { slug } }),
    columns: { role: true },
    with: { organization: { columns: organizationColumns } },
  });
  return member
    ? { organization: member.organization, role: toMemberRole(member.role) }
    : null;
};

/**
 * An ACTIVE namespace of an organization the user is a member of, with the
 * user's role there; null otherwise (missing, other org, not ACTIVE).
 */
export const getNamespaceForMember = async ({
  namespaceId,
  userId,
}: {
  namespaceId: string;
  userId: string;
}) => {
  const found = await drizzleDb.query.namespace.findFirst({
    where: whereOf({
      id: namespaceId,
      status: NamespaceStatus.ACTIVE,
      organization: { members: { userId } },
    }),
    with: {
      organization: {
        columns: organizationColumns,
        with: {
          members: { where: whereOf({ userId }), columns: { role: true } },
        },
      },
    },
  });
  if (!found) return null;

  const {
    organization: { members, ...organization },
    ...namespace
  } = found;
  return {
    namespace: namespace satisfies Namespace,
    organization,
    role: toMemberRole(members[0]?.role ?? "member"),
  };
};
