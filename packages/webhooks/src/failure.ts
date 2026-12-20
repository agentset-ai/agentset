import { and, eq, gt, isNull } from "drizzle-orm";

import type { DbOrTx } from "@agentset/db/drizzle";
import {
  increment,
  organization,
  updateOrThrow,
  webhook as webhookTable,
} from "@agentset/db/drizzle";

import { webhookCache } from "./cache";
import {
  WEBHOOK_FAILURE_DISABLE_THRESHOLD,
  WEBHOOK_FAILURE_NOTIFY_THRESHOLDS,
} from "./constants";

// in the jobs' error allowlist (packages/jobs/src/errors.ts)
const WEBHOOK_NOT_FOUND = "Webhook not found";
const ORGANIZATION_NOT_FOUND = "Organization not found";

export interface WebhookFailureResult {
  webhook: {
    id: string;
    url: string;
    consecutiveFailures: number;
    disabledAt: Date | null;
    organizationId: string;
  };
  shouldNotify: boolean;
  shouldDisable: boolean;
  wasDisabled: boolean;
}

export interface HandleWebhookFailureParams {
  db: DbOrTx;
  webhookId: string;
}

/**
 * Handle webhook delivery failure.
 * Increments failure count and determines if notification/disable is needed.
 */
export const handleWebhookFailure = async ({
  db,
  webhookId,
}: HandleWebhookFailureParams): Promise<WebhookFailureResult> => {
  // Update failure count atomically; a deleted webhook throws (as Prisma's
  // P2025 did)
  const webhook = await updateOrThrow(
    db
      .update(webhookTable)
      .set({
        consecutiveFailures: increment(webhookTable.consecutiveFailures),
        lastFailedAt: new Date(),
      })
      .where(eq(webhookTable.id, webhookId))
      .returning({
        id: webhookTable.id,
        url: webhookTable.url,
        consecutiveFailures: webhookTable.consecutiveFailures,
        disabledAt: webhookTable.disabledAt,
        organizationId: webhookTable.organizationId,
      }),
    WEBHOOK_NOT_FOUND,
  );

  const shouldNotify =
    !webhook.disabledAt &&
    WEBHOOK_FAILURE_NOTIFY_THRESHOLDS.includes(
      webhook.consecutiveFailures as 5 | 10 | 15,
    );

  const shouldDisable =
    !webhook.disabledAt &&
    webhook.consecutiveFailures >= WEBHOOK_FAILURE_DISABLE_THRESHOLD;

  return {
    webhook,
    shouldNotify,
    shouldDisable,
    wasDisabled: !!webhook.disabledAt,
  };
};

export interface DisableWebhookParams {
  db: DbOrTx;
  webhookId: string;
  organizationId: string;
}

/**
 * Disable a webhook and update organization webhookEnabled flag if needed.
 */
export const disableWebhook = async ({
  db,
  webhookId,
  organizationId,
}: DisableWebhookParams): Promise<void> => {
  await updateOrThrow(
    db
      .update(webhookTable)
      .set({ disabledAt: new Date() })
      .where(eq(webhookTable.id, webhookId))
      .returning({ id: webhookTable.id }),
    WEBHOOK_NOT_FOUND,
  );

  // Update organization webhookEnabled flag if no active webhooks remain
  const activeWebhooks = await db.$count(
    webhookTable,
    and(
      eq(webhookTable.organizationId, organizationId),
      isNull(webhookTable.disabledAt),
    ),
  );

  if (activeWebhooks === 0) {
    await updateOrThrow(
      db
        .update(organization)
        .set({ webhookEnabled: false })
        .where(eq(organization.id, organizationId))
        .returning({ id: organization.id }),
      ORGANIZATION_NOT_FOUND,
    );
  }

  // Invalidate webhook cache
  await webhookCache.invalidateOrg(organizationId);
};

export interface ResetWebhookFailureCountParams {
  db: DbOrTx;
  webhookId: string;
}

/**
 * Reset webhook failure count on successful delivery.
 * Uses atomic update to avoid race conditions.
 */
export const resetWebhookFailureCount = async ({
  db,
  webhookId,
}: ResetWebhookFailureCountParams): Promise<void> => {
  // Atomic reset: only update if there were previous failures. A port of
  // updateMany: matching no row (no failures, or a deleted webhook) is fine.
  // ast-grep-ignore: drizzle-r8-returning
  await db
    .update(webhookTable)
    .set({
      consecutiveFailures: 0,
      lastFailedAt: null,
    })
    .where(
      and(
        eq(webhookTable.id, webhookId),
        gt(webhookTable.consecutiveFailures, 0),
      ),
    );
};

export interface GetOrganizationOwnerParams {
  db: DbOrTx;
  organizationId: string;
}

export interface OrganizationOwnerResult {
  email: string;
  organization: {
    name: string;
    slug: string;
  };
}

/**
 * Get organization owner for email notifications.
 */
export const getOrganizationOwner = async ({
  db,
  organizationId,
}: GetOrganizationOwnerParams): Promise<OrganizationOwnerResult | null> => {
  const member = await db.query.member.findFirst({
    where: { organizationId, role: "owner" },
    columns: {},
    with: {
      organization: { columns: { name: true, slug: true } },
      user: { columns: { email: true } },
    },
  });

  if (!member?.user.email) {
    return null;
  }

  return {
    email: member.user.email,
    organization: member.organization,
  };
};
