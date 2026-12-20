import { z } from "zod/v4";

import type { LegacyMeta } from "./base";
import { makeCodeSamples, ts } from "../openapi/code-samples";
import { namespaceIdPathSchema, tenantHeaderSchema } from "../openapi/params";
import {
  createNamespaceSchema,
  NamespaceSchema,
  updateNamespaceSchema,
} from "../schemas/namespace";
import { namespacePath, pub } from "./base";

const list = pub
  .route({
    method: "GET",
    path: "/v1/namespace",
    operationId: "listNamespaces",
    summary: "Retrieve a list of namespaces",
    description:
      "Retrieve a list of namespaces for the authenticated organization.",
    tags: ["Namespaces"],
    successStatus: 200,
    successDescription: "The retrieved namespaces",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "GET /v1/namespace",
      extensions: {
        "x-speakeasy-name-override": "list",
        ...makeCodeSamples(
          ts`
const namespaces = await agentset.namespaces.list();
console.log(namespaces);
`,
          { isNs: false },
        ),
      },
    },
  })
  .output(z.array(NamespaceSchema));

const create = pub
  .route({
    method: "POST",
    path: "/v1/namespace",
    operationId: "createNamespace",
    summary: "Create a namespace.",
    description: "Create a namespace for the authenticated organization.",
    tags: ["Namespaces"],
    successStatus: 201,
    successDescription: "The created namespace",
  })
  .meta({
    minRole: "admin",
    legacy: {
      envelope: "data",
      routeName: "POST /v1/namespace",
      body: createNamespaceSchema,
      extensions: {
        "x-speakeasy-name-override": "create",
        "x-speakeasy-usage-example": true,
        ...makeCodeSamples(
          ts`
const namespace = await agentset.namespaces.create({
  name: "My Knowledge Base",
  slug: "my-knowledge-base",
  // embeddingConfig: {...},
  // vectorStoreConfig: {...},
});
console.log(namespace);
`,
          { isNs: false },
        ),
      },
    },
  })
  .input(createNamespaceSchema)
  .output(NamespaceSchema);

const get = pub
  .route({
    method: "GET",
    path: "/v1/namespace/{namespaceId}",
    operationId: "getNamespace",
    summary: "Retrieve a namespace",
    description: "Retrieve the info for a namespace.",
    tags: ["Namespaces"],
    successStatus: 200,
    successDescription: "The retrieved namespace",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "GET /v1/namespace/[namespaceId]",
      params: [namespaceIdPathSchema],
      extensions: {
        "x-speakeasy-name-override": "get",
        ...makeCodeSamples(
          ts`
const namespace = await agentset.namespaces.get("ns_xxx");
console.log(namespace);
`,
          { isNs: false },
        ),
      },
    },
  })
  .input(z.object(namespacePath))
  .output(NamespaceSchema);

const updateRoute = {
  method: "PATCH",
  path: "/v1/namespace/{namespaceId}",
  operationId: "updateNamespace",
  summary: "Update a namespace.",
  description:
    "Update a namespace for the authenticated organization. If there is no change, return it as it is.",
  tags: ["Namespaces"],
  successStatus: 200,
  successDescription: "The updated namespace",
} as const;

const updateLegacy = {
  envelope: "data",
  routeName: "PATCH /v1/namespace/[namespaceId]",
  params: [namespaceIdPathSchema],
  body: updateNamespaceSchema,
  extensions: {
    "x-speakeasy-name-override": "update",
    "x-speakeasy-max-method-params": 2,
    ...makeCodeSamples(
      ts`
const updatedNamespace = await agentset.namespaces.update("ns_xxx", {
  name: "Updated Knowledge Base",
});
console.log(updatedNamespace);
`,
      { isNs: false },
    ),
  },
} satisfies LegacyMeta;

const updateInput = updateNamespaceSchema.extend(namespacePath);

const update = pub
  .route(updateRoute)
  .meta({ minRole: "admin", legacy: updateLegacy })
  .input(updateInput)
  .output(NamespaceSchema);

/** `PUT = PATCH` in the legacy route file; same routeName. */
const updatePut = pub
  .route({ ...updateRoute, method: "PUT", operationId: "updateNamespacePut" })
  .meta({ minRole: "admin", legacy: { ...updateLegacy, hidden: true } })
  .input(updateInput)
  .output(NamespaceSchema);

const del = pub
  .route({
    method: "DELETE",
    path: "/v1/namespace/{namespaceId}",
    operationId: "deleteNamespace",
    summary: "Delete a namespace.",
    description:
      "Delete a namespace for the authenticated organization. This will delete all the data associated with the namespace.",
    tags: ["Namespaces"],
    successStatus: 200,
    successDescription: "The deleted namespace",
  })
  .meta({
    minRole: "admin",
    legacy: {
      envelope: "data",
      routeName: "DELETE /v1/namespace/[namespaceId]",
      specSuccessStatus: 204,
      params: [namespaceIdPathSchema],
      extensions: {
        "x-speakeasy-name-override": "delete",
        "x-speakeasy-max-method-params": 1,
        ...makeCodeSamples(
          ts`
await agentset.namespaces.delete("ns_xxx");
console.log("Namespace queued for deletion");
`,
          { isNs: false },
        ),
      },
    },
  })
  .input(z.object(namespacePath))
  .output(NamespaceSchema);

/** Body ignored. */
const warmUp = pub
  .route({
    method: "POST",
    path: "/v1/namespace/{namespaceId}/warm-up",
    operationId: "warmUp",
    summary: "Warm cache for a namespace",
    description:
      "Pre-loads the namespace into the vector store's cache for faster query performance. Not all vector stores support this operation. Currently only Turbopuffer supports this operation.",
    tags: ["Namespaces"],
    successStatus: 200,
    successDescription: "Cache warming started",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "POST /v1/namespace/[namespaceId]/warm-up",
      params: [namespaceIdPathSchema, tenantHeaderSchema],
      extensions: {
        "x-speakeasy-name-override": "warmUp",
        "x-speakeasy-group": "namespace",
        ...makeCodeSamples(ts`
await ns.warmUp();
console.log("Cache warmed successfully");
`),
      },
    },
  })
  .input(z.object(namespacePath))
  .output(z.object({ status: z.boolean() }));

export const namespaces = {
  list,
  create,
  get,
  update,
  updatePut,
  delete: del,
  warmUp,
};
