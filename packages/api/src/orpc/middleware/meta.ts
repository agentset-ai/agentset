import type { AnyProcedure } from "@orpc/server";
import { os } from "@orpc/server";

import type { ContractMeta } from "@agentset/api-contract";

import type { BaseContext } from "../context";

/** Middleware builder of the public procedures, given what earlier middleware added. */
export const mw = <TContext extends object = object>() =>
  os.$context<BaseContext & TContext>().$meta<ContractMeta>({});

export const metaOf = (procedure: AnyProcedure) =>
  procedure["~orpc"].meta as ContractMeta;

/** Whether the procedure acts on `{namespaceId}` (from its route, else its input). */
export const isNamespaceScoped = (procedure: AnyProcedure, input: unknown) =>
  procedure["~orpc"].route.path?.includes("{namespaceId}") ??
  (!!input && typeof input === "object" && "namespaceId" in input);
