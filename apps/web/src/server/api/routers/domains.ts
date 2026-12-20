import type { ProtectedProcedureContext } from "@/server/api/trpc";
import { addDomainToVercel } from "@/lib/domains/add-domain";
import { getConfigResponse } from "@/lib/domains/get-config-response";
import {
  getDomainResponse,
  isDomainOnProject,
} from "@/lib/domains/get-domain-response";
import { removeDomainFromVercel } from "@/lib/domains/remove-domain";
import { normalizeDomain, validateDomain } from "@/lib/domains/utils";
import { verifyDomain } from "@/lib/domains/verify-domain";
import { ADMIN_ROLES, memberFilter } from "@/server/api/auth";
import { namespaceIdInput } from "@/server/api/ids";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod/v4";

import type { Domain } from "@agentset/db";
import { expireHostingCache } from "@agentset/api/hosting/cache";
import { isEuRegion } from "@agentset/utils";

const commonInput = z.object({
  namespaceId: namespaceIdInput,
});

export type DomainVerificationStatusProps =
  | "Valid Configuration"
  | "Invalid Configuration"
  | "Conflicting DNS Records"
  | "Pending Verification"
  | "Domain Not Found"
  | "Unknown Error";

const getHosting = async (
  ctx: ProtectedProcedureContext,
  input: z.infer<typeof commonInput>,
  roles?: string[],
) => {
  const hosting = await ctx.db.hosting.findFirst({
    where: {
      namespace: {
        id: input.namespaceId,
        organization: {
          members: { some: memberFilter(ctx, roles) },
        },
      },
    },
  });

  return hosting ?? null;
};

export const domainsRouter = createTRPCRouter({
  add: protectedProcedure
    .input(commonInput.extend({ domain: z.string() }))
    .mutation(async ({ ctx, input }) => {
      // stored as hosts are looked up; refused when any hosting has the
      // name in any case
      const slug = normalizeDomain(input.domain);
      const hosting = await getHosting(ctx, input, ADMIN_ROLES);
      if (!hosting) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Hosting not found",
        });
      }

      // get domain from hosting
      const domain = await ctx.db.domain.findUnique({
        where: {
          hostingId: hosting.id,
        },
      });

      if (domain) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "You already set a domain",
        });
      }

      const validDomain = await validateDomain(slug);

      if (validDomain.error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: validDomain.error,
        });
      }

      const vercelResponse = await addDomainToVercel(slug);
      if (
        vercelResponse.error &&
        vercelResponse.error.code !== "domain_already_in_use" // ignore this error
      ) {
        throw new TRPCError({
          code: "UNPROCESSABLE_CONTENT",
          message: vercelResponse.error.message,
        });
      }

      // a domain in use is accepted when it's already on this project
      if (
        isEuRegion &&
        vercelResponse.error?.code === "domain_already_in_use" &&
        !(await isDomainOnProject(slug))
      ) {
        throw new TRPCError({
          code: "CONFLICT",
          message: "Domain is already in use.",
        });
      }

      const created = await ctx.db.domain.create({
        data: {
          hostingId: hosting.id,
          slug,
        },
      });

      // K10 (misses aren't cached, so the new domain resolves either way)
      await expireHostingCache(hosting.id, { domains: [input.domain] });

      return created;
    }),
  checkStatus: protectedProcedure
    .input(commonInput)
    .query(async ({ ctx, input }) => {
      const hosting = await getHosting(ctx, input);
      if (!hosting) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Hosting not found",
        });
      }

      const domain = await ctx.db.domain.findUnique({
        where: {
          hostingId: hosting.id,
        },
      });

      if (!domain) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Domain not found" });
      }

      let status: DomainVerificationStatusProps = "Valid Configuration";

      const [domainJson, configJson] = await Promise.all([
        getDomainResponse(domain.slug),
        getConfigResponse(domain.slug),
      ]);

      if (domainJson.error?.code === "not_found") {
        // domain not found on Vercel project
        status = "Domain Not Found";
        return {
          status,
          response: { configJson, domainJson },
        };
      } else if (domainJson.error) {
        status = "Unknown Error";
        return {
          status,
          response: { configJson, domainJson },
        };
      }

      /**
       * Domain has DNS conflicts
       */
      if (configJson.conflicts && configJson.conflicts.length > 0) {
        status = "Conflicting DNS Records";
        return {
          status,
          response: { configJson, domainJson },
        };
      }

      /**
       * If domain is not verified, we try to verify now
       */
      if (!domainJson.verified) {
        status = "Pending Verification";
        const verificationJson = await verifyDomain(domain.slug);
        if (verificationJson.verified) {
          /**
           * Domain was just verified
           */
          status = "Valid Configuration";
        }

        return {
          status,
          response: { configJson, domainJson, verificationJson },
        };
      }

      let prismaResponse: Domain | null = null;
      if (!configJson.misconfigured) {
        prismaResponse = await ctx.db.domain.update({
          where: {
            id: domain.id,
          },
          data: {
            verified: true,
            lastChecked: new Date(),
          },
        });
      } else {
        status = "Invalid Configuration";
        prismaResponse = await ctx.db.domain.update({
          where: {
            id: domain.id,
          },
          data: {
            verified: false,
            lastChecked: new Date(),
          },
        });
      }

      return {
        status,
        response: { configJson, domainJson, prismaResponse },
      };
    }),
  remove: protectedProcedure
    .input(commonInput)
    .mutation(async ({ ctx, input }) => {
      const hosting = await getHosting(ctx, input, ADMIN_ROLES);
      if (!hosting) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Hosting not found",
        });
      }

      const domain = await ctx.db.domain.findUnique({
        where: {
          hostingId: hosting.id,
        },
      });

      if (!domain) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Domain not found",
        });
      }

      // the project's entry stays while another row has the name in another
      // case (stored before names were lowercased)
      const shared = await ctx.db.domain.findFirst({
        where: {
          id: { not: domain.id },
          slug: { equals: domain.slug, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (!shared) {
        const vercelResponse = await removeDomainFromVercel(domain.slug);
        // ignore not_found error
        if (vercelResponse.error && vercelResponse.error.code !== "not_found") {
          throw new TRPCError({
            code: "UNPROCESSABLE_CONTENT",
            message: vercelResponse.error.message,
          });
        }
      }

      const deleted = await ctx.db.domain.delete({
        where: {
          id: domain.id,
        },
      });

      // K10: a removed domain stops serving the hosting on the next request
      await expireHostingCache(hosting.id, { domains: [domain.slug] });

      return deleted;
    }),
});
