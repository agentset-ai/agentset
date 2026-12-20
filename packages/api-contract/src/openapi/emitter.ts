/**
 * Emits the OpenAPI operations from the contract with zod-openapi (the
 * generator that produced the legacy spec), so the published spec stays
 * byte-equal: same schema instances, same key order, same components.
 */
import type { AnyContractRouter, Route } from "@orpc/contract";
import type {
  ZodOpenApiOperationObject,
  ZodOpenApiPathsObject,
} from "zod-openapi";
import type { z } from "zod/v4";

import type { LegacyMeta } from "../contract/base";
import { getLegacy, listProcedures } from "../contract/base";
import { openApiErrorResponses, successSchema } from "./responses";

export interface SpecOperation {
  route: Route;
  output?: z.ZodType;
  legacy: LegacyMeta;
}

/** Method order inside a path item, as in the legacy spec. */
const METHOD_ORDER = ["get", "post", "put", "patch", "delete"];

export const specOperations = (router: AnyContractRouter): SpecOperation[] =>
  listProcedures(router).map(({ path, procedure }) => {
    const legacy = getLegacy(procedure);
    if (!legacy) throw new Error(`${path.join(".")} has no legacy meta`);
    const def = procedure["~orpc"];
    return {
      route: def.route,
      output: def.outputSchema as z.ZodType | undefined,
      legacy,
    };
  });

const documentedData = ({ route, output, legacy }: SpecOperation) => {
  const data =
    legacy.specData ??
    (legacy.envelope === "paginated"
      ? (output as z.ZodObject | undefined)?.shape.data
      : output);
  if (!data) {
    throw new Error(`${route.operationId} documents no response body`);
  }
  return data as z.ZodType;
};

/** Keys in the order of the legacy operation objects (zod-openapi keeps it). */
const toOperation = (op: SpecOperation): ZodOpenApiOperationObject => {
  const { route, legacy } = op;
  const { "x-codeSamples": codeSamples, ...extensions } =
    legacy.extensions ?? {};
  const status = legacy.specSuccessStatus ?? route.successStatus ?? 200;

  return {
    operationId: route.operationId,
    ...extensions,
    summary: route.summary,
    description: route.description,
    ...(legacy.params && { parameters: legacy.params }),
    ...(legacy.query && { requestParams: { query: legacy.query } }),
    ...(legacy.body && {
      requestBody: {
        required: true,
        content: { "application/json": { schema: legacy.body } },
      },
    }),
    responses: {
      [String(status)]: {
        description: route.successDescription ?? "OK",
        content: {
          "application/json": {
            schema: successSchema(documentedData(op), {
              hasPagination: legacy.envelope === "paginated",
            }),
          },
        },
      },
      ...openApiErrorResponses,
    },
    ...(route.tags && { tags: [...route.tags] }),
    security: [{ token: [] }],
    ...(codeSamples !== undefined && { "x-codeSamples": codeSamples }),
  };
};

/**
 * The `paths` object: hidden operations left out, paths in `pathOrder`
 * (every documented path must be listed), methods in METHOD_ORDER.
 */
export const buildPaths = (
  operations: readonly SpecOperation[],
  pathOrder: readonly string[],
): ZodOpenApiPathsObject => {
  const located = operations
    .filter((op) => !op.legacy.hidden)
    .map((op) => {
      const { path, method } = op.route;
      if (!path || !method) {
        throw new Error(`${op.route.operationId} has no method or path`);
      }
      const rank = pathOrder.indexOf(path);
      if (rank === -1) {
        throw new Error(`${path} is missing from the spec path order`);
      }
      return { op, path, method: method.toLowerCase(), rank };
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        METHOD_ORDER.indexOf(a.method) - METHOD_ORDER.indexOf(b.method),
    );

  const paths: Record<string, Record<string, ZodOpenApiOperationObject>> = {};
  for (const { op, path, method } of located) {
    const item = (paths[path] ??= {});
    if (item[method]) {
      throw new Error(`${method.toUpperCase()} ${path} is documented twice`);
    }
    item[method] = toOperation(op);
  }
  return paths;
};
