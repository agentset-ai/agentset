import { cache } from "react";
import { TRPCError } from "@trpc/server";

import type { ProtectedProcedureContext } from "./trpc";

export const ADMIN_ROLES = ["admin", "owner"];

/**
 * Prisma filter for the current user's membership, limited to `roles` when given.
 * Use it on organization relations: `members: { some: memberFilter(ctx, roles) }`.
 */
export const memberFilter = (
  ctx: ProtectedProcedureContext,
  roles?: string[],
) => ({
  userId: ctx.session.user.id,
  ...(roles ? { role: { in: roles } } : {}),
});

/**
 * Returns the current user's membership in the organization. Throws when the
 * user isn't a member, or when `roles` is given and the member's role isn't in it.
 */
export const validateIsMember = async (
  ctx: ProtectedProcedureContext,
  orgId: string | { slug: string },
  roles?: string[],
) => {
  const member = await ctx.db.member.findFirst({
    where: {
      userId: ctx.session.user.id,
      ...(typeof orgId === "string"
        ? { organizationId: orgId }
        : {
            organization: {
              slug: orgId.slug,
            },
          }),
    },
    select: {
      id: true,
      role: true,
      organizationId: true,
    },
  });

  if (!member) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }

  if (roles && !roles.includes(member.role)) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }

  return member;
};

export const getNamespaceByUser = cache(
  async (
    ctx: ProtectedProcedureContext,
    idOrSlug:
      | {
          id: string;
        }
      | {
          slug: string;
        },
  ) => {
    return await ctx.db.namespace.findFirst({
      where: {
        ...("id" in idOrSlug ? { id: idOrSlug.id } : { slug: idOrSlug.slug }),
        organization: {
          members: { some: { userId: ctx.session.user.id } },
        },
      },
    });
  },
);
