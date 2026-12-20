import { NamespaceSchema } from "@agentset/api-contract/schemas/namespace";
import { getNamespaceVectorStore } from "@agentset/engine";

import type { ProcedureContext } from "../../orpc/context";
import { AgentsetApiError } from "../../errors";
import { pub } from "../../orpc/base";
import { toNamespaceOutput } from "../../orpc/mappers/namespace";
import { scopedNamespace } from "../../orpc/middleware/namespace";
import { createNamespace } from "../../services/namespaces/create";
import { deleteNamespace } from "../../services/namespaces/delete";
import { listNamespaces } from "../../services/namespaces/list";
import { updateNamespace } from "../../services/namespaces/update";
import { assertValidNamespaceConfigs } from "../../services/namespaces/validate";

/** P1: ACTIVE namespaces, oldest first (B-5). */
const list = pub.namespaces.list.handler(async ({ context }) => {
  const namespaces = await listNamespaces({
    organizationId: context.organization.id,
  });
  // parsed one by one, as legacy: a bad row's 422 names the field, not its index
  return namespaces.map((namespace) =>
    NamespaceSchema.parse(toNamespaceOutput(namespace)),
  );
});

/**
 * P2: provider checks, then the row. B-6: for API keys US keeps only name
 * and slug; session callers (the dashboard) keep their configs on both
 * regions and count the namespace (RT-C2, createNamespace).
 */
const create = pub.namespaces.create.handler(async ({ input, context }) => {
  await assertValidNamespaceConfigs(input);
  const namespace = await createNamespace({
    ...input,
    organizationId: context.organization.id,
    dashboard: context.principal.kind === "session",
  });
  return toNamespaceOutput(namespace);
});

/** P3: the namespace the middleware resolved (API keys: K2 cache, B-4). */
const get = pub.namespaces.get.handler(({ context }) =>
  toNamespaceOutput(scopedNamespace(context)),
);

const updateHandler = async ({
  input,
  context,
}: {
  input: { name?: string; slug?: string };
  context: ProcedureContext;
}) => {
  const updated = await updateNamespace({
    namespace: scopedNamespace(context),
    name: input.name,
    slug: input.slug,
  });
  return toNamespaceOutput(updated);
};

/** P4 (`minRole: admin` for sessions). */
const update = pub.namespaces.update.handler(updateHandler);

/** P5: the hidden PUT alias of P4 (B-9); same routeName. */
const updatePut = pub.namespaces.updatePut.handler(updateHandler);

/**
 * P6 (`minRole: admin` for sessions). B-1: 200 with the namespace as the
 * delete left it (a fresh row, never the cache); the spec keeps 204 until
 * L2-10.
 */
const del = pub.namespaces.delete.handler(async ({ context }) => {
  const deleted = await deleteNamespace({
    namespaceId: scopedNamespace(context).id,
  });
  return toNamespaceOutput(deleted);
});

/** P7: the body is ignored. */
const warmUp = pub.namespaces.warmUp.handler(async ({ context }) => {
  const vectorStore = await getNamespaceVectorStore(
    scopedNamespace(context),
    context.tenantId,
  );
  const result = await vectorStore.warmCache();

  if (result === "UNSUPPORTED") {
    throw new AgentsetApiError({
      code: "bad_request",
      message: "Warm cache is not supported for this vector store",
    });
  }

  return { status: true };
});

export const namespaces = {
  list,
  create,
  get,
  update,
  updatePut,
  delete: del,
  warmUp,
};
