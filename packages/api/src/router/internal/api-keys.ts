import { z } from "zod/v4";

import { internal } from "../../orpc/internal";
import { hasRole } from "../../orpc/middleware/role";
import { createApiKey } from "../../services/api-key/create";
import { deleteApiKey } from "../../services/api-key/delete";
import { getDefaultApiKey, listApiKeys } from "../../services/api-key/list";

/** I10: the organization's keys, without the key itself. */
const list = internal
  .meta({ minRole: "admin" })
  .handler(({ context }) =>
    listApiKeys({ organizationId: context.organization.id }),
  );

/** I11: the default key for the API examples: admins only, null for members (S-6). */
const getDefault = internal.handler(({ context }) =>
  hasRole(context.role ?? "member", "admin")
    ? getDefaultApiKey({ organizationId: context.organization.id })
    : null,
);

/** I12: the new key, with the key itself (shown once). */
const create = internal
  .meta({ minRole: "admin" })
  .input(z.object({ label: z.string(), scope: z.enum(["all"]) }))
  .handler(({ input, context }) =>
    createApiKey({ ...input, organizationId: context.organization.id }),
  );

/** I13: deletes one of the organization's keys (S-1), expired first (K4). */
const del = internal
  .meta({ minRole: "admin" })
  .input(z.object({ id: z.string() }))
  .handler(async ({ input, context }) => {
    await deleteApiKey({
      id: input.id,
      organizationId: context.organization.id,
    });
    return { success: true as const };
  });

export const apiKeys = { list, getDefault, create, delete: del };
