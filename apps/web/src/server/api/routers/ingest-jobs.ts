import { emitIngestJobWebhook } from "@/lib/webhook/emit";
import { jobIdInput, namespaceIdInput } from "@/server/api/ids";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { createIngestJob } from "@/services/ingest-jobs/create";
import { deleteIngestJob } from "@/services/ingest-jobs/delete";
import { getPaginationArgs, paginateResults } from "@/services/pagination";
import { TRPCError } from "@trpc/server";
import { waitUntil } from "@vercel/functions";
import { z } from "zod/v4";

import {
  createIngestJobSchema,
  getIngestionJobsSchema,
} from "@agentset/api-contract/schemas/ingest-job";
import { IngestJobStatus } from "@agentset/db";
import { triggerReIngestJob } from "@agentset/jobs";
import { isFreePlan } from "@agentset/stripe/plans";

import { getNamespaceByUser } from "../auth";

export const ingestJobRouter = createTRPCRouter({
  all: protectedProcedure
    .input(getIngestionJobsSchema.extend({ namespaceId: namespaceIdInput }))
    .query(async ({ ctx, input }) => {
      const namespace = await getNamespaceByUser(ctx, {
        id: input.namespaceId,
      });

      if (!namespace) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const { where, ...paginationArgs } = getPaginationArgs(
        input,
        {
          orderBy: input.orderBy,
          order: input.order,
        },
        "job_",
      );

      const ingestJobs = await ctx.db.ingestJob.findMany({
        where: {
          namespaceId: input.namespaceId,
          ...(input.statuses &&
            input.statuses.length > 0 && {
              status: { in: input.statuses },
            }),
          ...where,
        },
        select: {
          id: true,
          status: true,
          name: true,
          tenantId: true,
          completedAt: true,
          failedAt: true,
          error: true,
          queuedAt: true,
          createdAt: true,
        },
        ...paginationArgs,
      });

      return paginateResults(input, ingestJobs);
    }),
  getConfig: protectedProcedure
    .input(z.object({ jobId: jobIdInput, namespaceId: namespaceIdInput }))
    .query(async ({ ctx, input }) => {
      const namespace = await getNamespaceByUser(ctx, {
        id: input.namespaceId,
      });

      if (!namespace) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const ingestJob = await ctx.db.ingestJob.findUnique({
        where: {
          id: input.jobId,
          namespaceId: namespace.id,
        },
        select: {
          config: true,
        },
      });

      if (!ingestJob) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      return ingestJob.config;
    }),
  ingest: protectedProcedure
    .input(
      createIngestJobSchema.extend({
        namespaceId: namespaceIdInput,
      }),
    )
    .mutation(async ({ ctx, input: { namespaceId, ...input } }) => {
      const namespace = await getNamespaceByUser(ctx, {
        id: namespaceId,
      });

      if (!namespace) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const organization = await ctx.db.organization.findUnique({
        where: { id: namespace.organizationId },
      });

      if (!organization) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      // if it's not a pro plan, check if the user has exceeded the limit
      // pro plan is unlimited with usage based billing
      if (
        isFreePlan(organization.plan) &&
        organization.totalPages >= organization.pagesLimit
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You've reached the maximum number of pages.",
        });
      }

      return await createIngestJob({
        data: input,
        organizationId: namespace.organizationId,
        namespaceId: namespace.id,
        plan: organization.plan,
      });
    }),
  delete: protectedProcedure
    .input(z.object({ jobId: jobIdInput, namespaceId: namespaceIdInput }))
    .mutation(async ({ ctx, input }) => {
      const namespace = await getNamespaceByUser(ctx, {
        id: input.namespaceId,
      });

      if (!namespace) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const ingestJob = await ctx.db.ingestJob.findUnique({
        where: {
          id: input.jobId,
          namespaceId: namespace.id,
        },
        select: { id: true, status: true },
      });

      if (!ingestJob) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      if (
        ingestJob.status === IngestJobStatus.QUEUED_FOR_DELETE ||
        ingestJob.status === IngestJobStatus.DELETING
      ) {
        throw new TRPCError({ code: "BAD_REQUEST" });
      }

      const updatedIngestJob = await deleteIngestJob({
        jobId: ingestJob.id,
        organizationId: namespace.organizationId,
      });

      return updatedIngestJob;
    }),
  reIngest: protectedProcedure
    .input(z.object({ jobId: jobIdInput, namespaceId: namespaceIdInput }))
    .mutation(async ({ ctx, input }) => {
      const namespace = await getNamespaceByUser(ctx, {
        id: input.namespaceId,
      });

      if (!namespace) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      const [ingestJob, organization] = await Promise.all([
        ctx.db.ingestJob.findUnique({
          where: {
            id: input.jobId,
            namespaceId: namespace.id,
          },
          select: { id: true, status: true },
        }),
        ctx.db.organization.findUnique({
          where: { id: namespace.organizationId },
          select: { plan: true },
        }),
      ]);

      if (!ingestJob || !organization) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }

      if (
        ingestJob.status === IngestJobStatus.PRE_PROCESSING ||
        ingestJob.status === IngestJobStatus.PROCESSING
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Job is already being processed",
        });
      }

      const handle = await triggerReIngestJob(
        {
          jobId: ingestJob.id,
        },
        organization.plan,
      );

      const updatedJob = await ctx.db.ingestJob.update({
        where: { id: ingestJob.id },
        data: {
          status: IngestJobStatus.QUEUED_FOR_RESYNC,
          queuedAt: new Date(),
          workflowRunsIds: { push: handle.id },
        },
        select: {
          id: true,
          name: true,
          namespaceId: true,
          status: true,
          error: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      // Emit ingest_job.queued_for_resync webhook
      waitUntil(
        emitIngestJobWebhook({
          trigger: "ingest_job.queued_for_resync",
          ingestJob: {
            ...updatedJob,
            organizationId: namespace.organizationId,
          },
        }),
      );

      return ingestJob;
    }),
});
