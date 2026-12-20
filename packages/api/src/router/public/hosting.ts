import type { z } from "zod/v4";

import type { updateHostingSchema } from "@agentset/api-contract/schemas/hosting";

import type { ProcedureContext } from "../../orpc/context";
import { AgentsetApiError } from "../../errors";
import { pub } from "../../orpc/base";
import { toHostingOutput } from "../../orpc/mappers/hosting";
import { scopedNamespace } from "../../orpc/middleware/namespace";
import { deleteHosting } from "../../services/hosting/delete";
import { enableHosting } from "../../services/hosting/enable";
import { getHosting } from "../../services/hosting/get";
import { updateHosting } from "../../services/hosting/update";

const notFound = () =>
  new AgentsetApiError({
    code: "not_found",
    message: "Hosting not found for this namespace.",
  });

/** P21. */
const get = pub.hosting.get.handler(async ({ context }) => {
  const hosting = await getHosting({
    namespaceId: scopedNamespace(context).id,
  });
  if (!hosting) throw notFound();
  return toHostingOutput(hosting);
});

/** P22 (`minRole: admin` for sessions). The body is ignored (the TS SDK sends `{}`). */
const enable = pub.hosting.enable.handler(async ({ context }) => {
  const hosting = await enableHosting({
    namespaceId: scopedNamespace(context).id,
  });
  return toHostingOutput(hosting);
});

const updateHandler = async ({
  input,
  context,
}: {
  input: z.infer<typeof updateHostingSchema> & { namespaceId: string };
  context: ProcedureContext;
}) => {
  const { namespaceId: _namespaceId, ...body } = input;
  const hosting = await updateHosting({
    namespaceId: scopedNamespace(context).id,
    input: body,
  });
  return toHostingOutput(hosting);
};

/**
 * P23 (`minRole: admin` for sessions): the image fields refine
 * asynchronously, which input validation awaits. Expires the hosting's
 * runtime cache (K6).
 */
const update = pub.hosting.update.handler(updateHandler);

/** P24: the hidden PUT alias of P23 (B-9); same routeName. */
const updatePut = pub.hosting.updatePut.handler(updateHandler);

/**
 * P25 (`minRole: admin` for sessions). B-1: 200 with the configuration as
 * read before the delete; the spec keeps 204 until L2-10. Deleting expires
 * the hosting's runtime cache (K7). The body is ignored.
 */
const del = pub.hosting.delete.handler(async ({ context }) => {
  const namespaceId = scopedNamespace(context).id;
  const hosting = await getHosting({ namespaceId });
  if (!hosting) throw notFound();

  await deleteHosting({ namespaceId });
  return toHostingOutput(hosting);
});

export const hosting = {
  get,
  enable,
  update,
  updatePut,
  delete: del,
};
