import { z } from "zod/v4";

import type { LegacyMeta } from "./base";
import { makeCodeSamples, ts } from "../openapi/code-samples";
import { namespaceIdPathSchema } from "../openapi/params";
import { HostingSchema, updateHostingSchema } from "../schemas/hosting";
import { namespacePath, pub } from "./base";

const hostingPath = "/v1/namespace/{namespaceId}/hosting";

const get = pub
  .route({
    method: "GET",
    path: hostingPath,
    operationId: "getHosting",
    summary: "Retrieve hosting configuration",
    description: "Retrieve the hosting configuration for a namespace.",
    tags: ["Hosting"],
    successStatus: 200,
    successDescription: "The hosting configuration",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "GET /v1/namespace/[namespaceId]/hosting",
      params: [namespaceIdPathSchema],
      extensions: {
        "x-speakeasy-name-override": "get",
        ...makeCodeSamples(
          ts`
const hosting = await ns.hosting.get();
console.log(hosting);
`,
        ),
      },
    },
  })
  .input(z.object(namespacePath))
  .output(HostingSchema);

/** Body ignored (TS SDK sends `{}`). */
const enable = pub
  .route({
    method: "POST",
    path: hostingPath,
    operationId: "enableHosting",
    summary: "Enable hosting",
    description: "Enable hosting for a namespace.",
    tags: ["Hosting"],
    successStatus: 201,
    successDescription: "The created hosting configuration",
  })
  .meta({
    minRole: "admin",
    legacy: {
      envelope: "data",
      routeName: "POST /v1/namespace/[namespaceId]/hosting",
      params: [namespaceIdPathSchema],
      extensions: {
        "x-speakeasy-name-override": "enable",
        ...makeCodeSamples(
          ts`
const hosting = await ns.hosting.enable();
console.log(hosting);
`,
        ),
      },
    },
  })
  .input(z.object(namespacePath))
  .output(HostingSchema);

const updateRoute = {
  method: "PATCH",
  path: hostingPath,
  operationId: "updateHosting",
  summary: "Update hosting configuration",
  description:
    "Update the hosting configuration for a namespace. If there is no change, return it as it is.",
  tags: ["Hosting"],
  successStatus: 200,
  successDescription: "The updated hosting configuration",
} as const;

const updateLegacy = {
  envelope: "data",
  routeName: "PATCH /v1/namespace/[namespaceId]/hosting",
  params: [namespaceIdPathSchema],
  body: updateHostingSchema,
  extensions: {
    "x-speakeasy-name-override": "update",
    "x-speakeasy-max-method-params": 1,
    ...makeCodeSamples(
      ts`
const updatedHosting = await ns.hosting.update({
  title: "My Knowledge Base",
  welcomeMessage: "Welcome to my knowledge base!",
  searchEnabled: true,
});
console.log(updatedHosting);
`,
    ),
  },
} satisfies LegacyMeta;

/** The image fields refine asynchronously: parse with `parseAsync`. */
const updateInput = updateHostingSchema.extend(namespacePath);

const update = pub
  .route(updateRoute)
  .meta({ minRole: "admin", legacy: updateLegacy })
  .input(updateInput)
  .output(HostingSchema);

/** `PUT = PATCH` in the legacy route file; same routeName. */
const updatePut = pub
  .route({ ...updateRoute, method: "PUT", operationId: "updateHostingPut" })
  .meta({ minRole: "admin", legacy: { ...updateLegacy, hidden: true } })
  .input(updateInput)
  .output(HostingSchema);

/** Body ignored. */
const del = pub
  .route({
    method: "DELETE",
    path: hostingPath,
    operationId: "deleteHosting",
    summary: "Delete hosting configuration",
    description: "Delete the hosting configuration for a namespace.",
    tags: ["Hosting"],
    successStatus: 200,
    successDescription: "The deleted hosting configuration",
  })
  .meta({
    minRole: "admin",
    legacy: {
      envelope: "data",
      routeName: "DELETE /v1/namespace/[namespaceId]/hosting",
      specSuccessStatus: 204,
      params: [namespaceIdPathSchema],
      extensions: {
        "x-speakeasy-name-override": "delete",
        ...makeCodeSamples(
          ts`
await ns.hosting.delete();
console.log("Hosting deleted");
`,
        ),
      },
    },
  })
  .input(z.object(namespacePath))
  .output(HostingSchema);

export const hosting = {
  get,
  enable,
  update,
  updatePut,
  delete: del,
};
