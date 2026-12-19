import type { AnyProcedure } from "@orpc/server";
import { os } from "@orpc/server";

import type { ContractMeta, ProcedureScope } from "@agentset/api-contract";

import type { BaseContext } from "../context";

/** Middleware builder of the public procedures, given what earlier middleware added. */
export const mw = <TContext extends object = object>() =>
  os.$context<BaseContext & TContext>().$meta<ContractMeta>({});

export const metaOf = (procedure: AnyProcedure) =>
  procedure["~orpc"].meta as ContractMeta;

/**
 * What the procedure acts on: a REST route with `{namespaceId}` is
 * namespace-scoped, other routes organization-scoped; without a route,
 * `meta.scope` (default organization). Never the caller's input.
 */
export const scopeOf = (procedure: AnyProcedure): ProcedureScope => {
  const path = procedure["~orpc"].route.path;
  if (path !== undefined) {
    return path.includes("{namespaceId}") ? "namespace" : "organization";
  }
  return metaOf(procedure).scope ?? "organization";
};
