import { z } from "zod/v4";

import { makeCodeSamples, ts } from "../openapi/code-samples";
import { namespaceIdPathSchema, tenantHeaderSchema } from "../openapi/params";
import { NodeSchema } from "../schemas/node";
import { queryVectorStoreSchema } from "../schemas/query";
import { namespacePath, pub } from "./base";

/** No output schema: the engine results are returned as they are (never validated). */
const execute = pub
  .route({
    method: "POST",
    path: "/v1/namespace/{namespaceId}/search",
    operationId: "search",
    summary: "Search a namespace",
    description: "Search a namespace for a query.",
    tags: ["Search"],
    successStatus: 200,
    successDescription: "The retrieved namespace",
  })
  .meta({
    legacy: {
      envelope: "data",
      routeName: "POST /v1/namespace/[namespaceId]/search",
      preValidation: ["searchQuota"],
      params: [namespaceIdPathSchema, tenantHeaderSchema],
      body: queryVectorStoreSchema,
      specData: z.array(NodeSchema),
      extensions: {
        "x-speakeasy-name-override": "execute",
        "x-speakeasy-group": "search",
        ...makeCodeSamples(ts`
const results = await ns.search("What is machine learning?", {
  topK: 20,
  rerank: true,
  rerankLimit: 10,
});
console.log(results);
`),
      },
    },
  })
  // extend keeps the rerankLimit <= topK check
  .input(queryVectorStoreSchema.extend(namespacePath));

export const search = { execute };
