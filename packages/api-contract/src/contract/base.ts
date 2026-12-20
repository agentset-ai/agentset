import type { AnyContractProcedure, AnyContractRouter } from "@orpc/contract";
import { isContractProcedure, oc } from "@orpc/contract";
import { z } from "zod/v4";

/**
 * How the REST boundary wraps a procedure's output: `{ success, data }` or
 * `{ success, data, pagination }`. There is no bodiless variant: the SDKs
 * parse a JSON body on every 2xx.
 */
export type Envelope = "data" | "paginated";

/** What the legacy public API does that oRPC doesn't model. */
export interface LegacyMeta {
  envelope: Envelope;
  /** `routeName` of the legacy handler, sent with the PostHog `api_request` event. */
  routeName: string;
  /** Routed but left out of the spec (the PUT aliases of the PATCH routes). */
  hidden?: boolean;
  /**
   * Quota checks legacy runs before it reads the body, so their 429 wins
   * over 400/422.
   */
  preValidation?: readonly PreValidationCheck[];
  /**
   * Documented 2xx status when it differs from `route.successStatus`, the
   * runtime status after cutover (the 4 deletes: documented 204, sent
   * 200 + body). deleteDocument / deleteIngestJob always sent 200 (B-2);
   * namespaces.delete and hosting.delete send 200 since their cutovers
   * (L2-06, L2-07; B-1).
   */
  specSuccessStatus?: number;

  // Spec only: the published spec is emitted from these, verbatim.
  /** The operation's `parameters`: path/header schemas carrying `.meta({ param })`. */
  params?: z.ZodType[];
  /** `requestParams.query` (GET): the same schema instance the input extends. */
  query?: z.ZodObject;
  /** `requestBody` schema: the same instance the input extends. */
  body?: z.ZodObject;
  /** Documented `data` when the output is not validated (search). */
  specData?: z.ZodType;
  /** `x-speakeasy-*` and `x-codeSamples`. */
  extensions?: Record<`x-${string}`, unknown>;
}

/**
 * - `freePagesQuota`: a free organization at its pages limit (ingest).
 * - `searchQuota`: an organization at its search limit (search).
 */
export type PreValidationCheck = "freePagesQuota" | "searchQuota";

/** Organization roles, least to most privileged. */
export const MEMBER_ROLES = ["member", "admin", "owner"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export interface ContractMeta {
  legacy?: LegacyMeta;
  /**
   * The least role a session caller needs in the procedure's organization
   * (default `member`). API keys act for the whole organization
   * and skip it. Not in the spec.
   */
  minRole?: MemberRole;
  /**
   * What a procedure without a REST route acts on (default `organization`):
   * `namespace` takes `namespaceId` from its input; `organizationSlug` the
   * organization of `orgSlug` in its input (dashboard pages addressed by
   * slug); `user` only the signed-in user (no organization). REST
   * procedures act on a namespace when their path has `{namespaceId}`.
   * Never inferred from the input. Not in the spec.
   */
  scope?: ProcedureScope;
}

export type ProcedureScope =
  "namespace" | "organization" | "organizationSlug" | "user";

export const pub = oc.$meta<ContractMeta>({});

export const getLegacy = (
  procedure: AnyContractProcedure,
): LegacyMeta | undefined => (procedure["~orpc"].meta as ContractMeta).legacy;

export interface ContractProcedureEntry {
  /** Keys from the router root, e.g. `["namespaces", "list"]`. */
  path: string[];
  procedure: AnyContractProcedure;
}

/** Every procedure of a contract router, depth first in key order. */
export const listProcedures = (
  router: AnyContractRouter,
  path: string[] = [],
): ContractProcedureEntry[] =>
  isContractProcedure(router)
    ? [{ path, procedure: router }]
    : Object.entries(router).flatMap(([key, child]) =>
        listProcedures(child, [...path, key]),
      );

export const paginationOutput = z.object({
  nextCursor: z.string().nullable(),
  prevCursor: z.string().nullable(),
  hasMore: z.boolean(),
});

/** Output of a `paginated` procedure; the boundary adds `success`. */
export const paginated = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), pagination: paginationOutput });

/** Path params of the public routes. */
export const namespacePath = { namespaceId: z.string() };
export const jobPath = { ...namespacePath, jobId: z.string() };
export const documentPath = { ...namespacePath, documentId: z.string() };
