import { ADMIN_ROLES, validateIsMember } from "@/server/api/auth";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { createApiKey, createApiKeySchema } from "@/services/api-key/create";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import { expireApiKeys } from "@agentset/api/api-key";

export const apiKeysRouter = createTRPCRouter({
  getApiKeys: protectedProcedure
    .input(
      z.object({
        orgId: z.string(),
      }),
    )
    .query(async ({ ctx, input }) => {
      // make sure the user is a member of the org
      const member = await ctx.db.member.findFirst({
        where: {
          userId: ctx.session.user.id,
          organizationId: input.orgId,
        },
        select: {
          id: true,
          role: true,
        },
      });

      if (!member || (member.role !== "admin" && member.role !== "owner")) {
        throw new TRPCError({ code: "UNAUTHORIZED" });
      }

      const apiKeys = await ctx.db.organizationApiKey.findMany({
        where: {
          organizationId: input.orgId,
        },
        omit: {
          key: true,
        },
      });

      return apiKeys;
    }),
  getDefaultApiKey: protectedProcedure
    .input(z.object({ orgId: z.string() }))
    .query(async ({ ctx, input }) => {
      const member = await validateIsMember(ctx, input.orgId);

      // only admins can read the raw key
      if (!ADMIN_ROLES.includes(member.role)) {
        return null;
      }

      const apiKey = await ctx.db.organizationApiKey.findFirst({
        where: {
          organizationId: input.orgId,
          label: "Default API Key",
        },
        select: { key: true },
      });

      return apiKey?.key ?? null;
    }),
  createApiKey: protectedProcedure
    .input(createApiKeySchema)
    .mutation(async ({ ctx, input }) => {
      const member = await ctx.db.member.findFirst({
        where: {
          userId: ctx.session.user.id,
          organizationId: input.organizationId,
        },
      });

      if (!member || (member.role !== "admin" && member.role !== "owner")) {
        throw new TRPCError({ code: "UNAUTHORIZED" });
      }

      const apiKey = await createApiKey(input);

      return apiKey;
    }),
  deleteApiKey: protectedProcedure
    .input(z.object({ orgId: z.string(), id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await validateIsMember(ctx, input.orgId, ADMIN_ROLES);

      const apiKey = await ctx.db.organizationApiKey.findFirst({
        where: {
          id: input.id,
          organizationId: input.orgId,
        },
        select: { id: true, key: true },
      });

      if (!apiKey) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "API key not found",
        });
      }

      // K4: the next request with this key fails auth. The cache entry goes
      // first: if Redis doesn't take that, the key is kept and the admin can
      // retry.
      if (!(await expireApiKeys([apiKey.key]))) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "Failed to delete the API key",
        });
      }

      await ctx.db.organizationApiKey.delete({
        where: {
          id: apiKey.id,
        },
      });

      return { success: true };
    }),
});
