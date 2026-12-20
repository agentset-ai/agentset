import { z } from "zod/v4";

import { isFreePlan } from "@agentset/stripe/plans";
import { normalizeId } from "@agentset/utils";
import {
  createWebhookSchema,
  updateWebhookSchema,
  WEBHOOK_TRIGGERS,
} from "@agentset/webhooks";

import { AgentsetApiError } from "../../errors";
import { internal } from "../../orpc/internal";
import { toAdminWebhook, toDashboardWebhook } from "../../orpc/mappers/webhook";
import { hasRole } from "../../orpc/middleware/role";
import { createWebhook } from "../../services/webhooks/create";
import { deleteWebhook } from "../../services/webhooks/delete";
import { listWebhookEvents } from "../../services/webhooks/events";
import { getWebhook, listWebhooks } from "../../services/webhooks/list";
import { regenerateWebhookSecret } from "../../services/webhooks/secret";
import { sendTestWebhook } from "../../services/webhooks/send-test";
import { toggleWebhook } from "../../services/webhooks/toggle";
import { updateWebhook } from "../../services/webhooks/update";
import { validateWebhook } from "../../services/webhooks/validate";

const webhookInput = z.object({ webhookId: z.string() });

/** Prefixed or raw namespace ids in; the raw ids are validated and stored. */
const namespaceIdsInput = z
  .array(z.string().transform((id) => normalizeId(id, "ns_")))
  .optional();

/** Creating and changing webhooks needs a paid plan. */
const requirePaidPlan = (plan: string) => {
  if (isFreePlan(plan)) {
    throw new AgentsetApiError({
      code: "forbidden",
      message:
        "Webhooks are only available on the Pro plan and above. Please upgrade to use this feature.",
    });
  }
};

/** I24: the organization's webhooks, newest first, without secrets. */
const list = internal.handler(async ({ context }) => {
  const webhooks = await listWebhooks({
    organizationId: context.organization.id,
  });
  return webhooks.map(toDashboardWebhook);
});

/** I25: one webhook with its delivery state; the secret for admins only. */
const get = internal.input(webhookInput).handler(async ({ input, context }) => {
  const webhook = await getWebhook({
    id: input.webhookId,
    organizationId: context.organization.id,
  });
  return {
    ...toDashboardWebhook(webhook),
    secret: hasRole(context.role ?? "member", "admin") ? webhook.secret : null,
    consecutiveFailures: webhook.consecutiveFailures,
    lastFailedAt: webhook.lastFailedAt,
    createdAt: webhook.createdAt,
  };
});

/** I26: the webhook's logged deliveries; none where logs are off (EU). */
const events = internal.input(webhookInput).handler(({ input, context }) =>
  listWebhookEvents({
    id: input.webhookId,
    organizationId: context.organization.id,
  }),
);

/** I27: the new webhook, with its secret. */
const create = internal
  .meta({ minRole: "admin" })
  .input(createWebhookSchema.extend({ namespaceIds: namespaceIdsInput }))
  .handler(async ({ input, context }) => {
    const organizationId = context.organization.id;
    requirePaidPlan(context.organization.plan);
    await validateWebhook({ input, organizationId });
    return toAdminWebhook(await createWebhook({ ...input, organizationId }));
  });

/** I28: changes the fields given; the secret only via regenerateSecret. */
const update = internal
  .meta({ minRole: "admin" })
  .input(
    updateWebhookSchema
      .omit({ secret: true })
      .extend({ webhookId: z.string(), namespaceIds: namespaceIdsInput }),
  )
  .handler(async ({ input: { webhookId, ...input }, context }) => {
    requirePaidPlan(context.organization.plan);
    return toAdminWebhook(
      await updateWebhook({
        id: webhookId,
        organizationId: context.organization.id,
        input,
      }),
    );
  });

/** I29: deletes the webhook. */
const del = internal
  .meta({ minRole: "admin" })
  .input(webhookInput)
  .handler(async ({ input, context }) => {
    await deleteWebhook({
      id: input.webhookId,
      organizationId: context.organization.id,
    });
    return { success: true as const };
  });

/** I30: disables the webhook, or enables it again. */
const toggle = internal
  .meta({ minRole: "admin" })
  .input(webhookInput)
  .handler(({ input, context }) =>
    toggleWebhook({
      id: input.webhookId,
      organizationId: context.organization.id,
    }),
  );

/** I31: queues the trigger's sample event to the webhook. */
const sendTest = internal
  .meta({ minRole: "admin" })
  .input(webhookInput.extend({ trigger: z.enum(WEBHOOK_TRIGGERS) }))
  .handler(async ({ input, context }) => {
    await sendTestWebhook({
      id: input.webhookId,
      organizationId: context.organization.id,
      trigger: input.trigger,
    });
    return { success: true as const };
  });

/** I32: a new signing secret, returned once. */
const regenerateSecret = internal
  .meta({ minRole: "admin" })
  .input(webhookInput)
  .handler(({ input, context }) =>
    regenerateWebhookSecret({
      id: input.webhookId,
      organizationId: context.organization.id,
    }),
  );

export const webhooks = {
  list,
  get,
  events,
  create,
  update,
  delete: del,
  toggle,
  sendTest,
  regenerateSecret,
};
