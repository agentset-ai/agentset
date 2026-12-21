import { schedules } from "@trigger.dev/sdk";
import { and, eq, gte, inArray } from "drizzle-orm";

import {
  decrement,
  organization as organizationTable,
  whereOf,
} from "@agentset/db/drizzle";
import { getAdjustedBillingCycleStart } from "@agentset/utils";

import { getDrizzle } from "../db";
import { sanitizeRunErrors } from "../errors";

const limit = 100;
export const usageCronJob = schedules.task({
  id: "reset-usage",
  // This route is used to update the usage stats of each organization.
  // Runs once every day at noon UTC (0 12 * * *)
  cron: "0 12 * * *",
  run: sanitizeRunErrors(async () => {
    const db = getDrizzle();

    while (true) {
      const organizations = await db.query.organization.findMany({
        where: whereOf({
          // Check only organizations that haven't been checked in the last 12 hours
          usageLastChecked: {
            lt: new Date(new Date().getTime() - 12 * 60 * 60 * 1000),
          },
        }),
        with: {
          members: {
            columns: {},
            with: {
              user: true,
            },
            where: whereOf({
              role: "owner",
            }),
            limit: 10, // Only send to the first 10 users
          },
        },
        orderBy: {
          usageLastChecked: "asc",
          createdAt: "asc",
        },
        limit,
      });

      if (organizations.length === 0) break;

      // Reset billing cycles for organizations that have
      // adjustedBillingCycleStart that matches today's date
      const billingReset: typeof organizations = [];
      const nonBillingReset: typeof organizations = [];
      const today = new Date().getDate();
      for (const organization of organizations) {
        // organizations that never subscribed don't have a billingCycleStart,
        // fall back to their creation day so their cycle still resets monthly
        const cycleStart =
          organization.billingCycleStart ?? organization.createdAt.getDate();
        if (getAdjustedBillingCycleStart(cycleStart) === today) {
          billingReset.push(organization);
        } else {
          nonBillingReset.push(organization);
        }
      }

      // TODO: send 30-day summary email
      // TODO: only reset usage if it's not over usageLimit by 2x
      if (billingReset.length > 0) {
        // Release pages deleted during the last cycle: they counted towards
        // the quota until now. This runs BEFORE usageLastChecked is advanced
        // so a failed release is retried instead of silently skipped for a
        // month. Decrementing by the observed value (instead of resetting to
        // 0) keeps deletions that happen while this cron runs, and the
        // deletedPages guard makes overlapping runs idempotent. updateMany
        // ignores organizations deleted since the findMany.
        await Promise.all(
          billingReset
            .filter(({ deletedPages }) => deletedPages > 0)
            .map(({ id, deletedPages }) =>
              // a port of updateMany: no row matches once the organization
              // is gone or another run released its pages
              // ast-grep-ignore: drizzle-r8-returning
              db
                .update(organizationTable)
                .set({
                  totalPages: decrement(
                    organizationTable.totalPages,
                    deletedPages,
                  ),
                  deletedPages: decrement(
                    organizationTable.deletedPages,
                    deletedPages,
                  ),
                })
                .where(
                  and(
                    eq(organizationTable.id, id),
                    gte(organizationTable.deletedPages, deletedPages),
                  ),
                ),
            ),
        );

        // Reset search usage for billing cycle restart
        // a port of updateMany: organizations deleted since the findMany
        // are skipped
        // ast-grep-ignore: drizzle-r8-returning
        await db
          .update(organizationTable)
          .set({
            searchUsage: 0,
            usageLastChecked: new Date(),
          })
          .where(
            inArray(
              organizationTable.id,
              billingReset.map(({ id }) => id),
            ),
          );
      }

      // Update usageLastChecked for organizations
      if (nonBillingReset.length > 0) {
        // a port of updateMany, like the reset above
        // ast-grep-ignore: drizzle-r8-returning
        await db
          .update(organizationTable)
          .set({
            usageLastChecked: new Date(),
          })
          .where(
            inArray(
              organizationTable.id,
              nonBillingReset.map(({ id }) => id),
            ),
          );
      }

      // Get all organizations that have exceeded usage
      // const exceedingUsage = organizations.filter(
      //   ({ searchUsage, searchLimit, pagesLimit, totalPages }) =>
      //     searchUsage > searchLimit || totalPages > pagesLimit,
      // );

      // if (exceedingUsage.length > 0) {
      //   // TODO: notify via email that they're exceeding the usage
      //   await Promise.allSettled(
      //     exceedingUsage.map(async (organization) => {
      //       const { slug, plan, members, searchLimit, searchUsage } =
      //         organization;
      //       const emails = members.map((member) => member.user.email);

      //       await log({
      //         message: `*${slug}* is over their *${capitalize(
      //           plan,
      //         )} Plan* usage limit. Usage: ${searchUsage}, Limit: ${searchLimit}, Email: ${emails.join(
      //           ", ",
      //         )}`,
      //         type: plan === "free" ? "cron" : "alerts",
      //       });
      //     }),
      //   );
      // }
    }
  }),
});
