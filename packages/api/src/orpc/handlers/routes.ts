import type { AnyRouter } from "@orpc/server";
import { traverseContractProcedures } from "@orpc/server";

import type { ContractMeta } from "@agentset/api-contract";

export interface RestRoute {
  method: string;
  path: string;
  /** Matches the path with any value in each `{param}`. */
  pattern: RegExp;
  /** Keys from the router root, e.g. `["public", "namespaces", "list"]`. */
  key: readonly string[];
}

type TraversedProcedure = Parameters<
  Parameters<typeof traverseContractProcedures>[1]
>[0]["contract"];

/** Only the public contract's procedures have REST routes. */
export const isRestProcedure = (procedure: TraversedProcedure) =>
  (procedure["~orpc"].meta as ContractMeta).legacy !== undefined &&
  procedure["~orpc"].route.path !== undefined;

const escape = (segment: string) =>
  segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The REST routes of the router's public procedures (eager routers only). */
export const restRoutes = (router: AnyRouter): RestRoute[] => {
  const routes: RestRoute[] = [];
  traverseContractProcedures({ router, path: [] }, ({ contract, path }) => {
    if (!isRestProcedure(contract)) return;
    const route = contract["~orpc"].route;
    const pattern = route
      .path!.split("/")
      .map((segment) => (/^\{.+\}$/.test(segment) ? "[^/]+" : escape(segment)))
      .join("/");
    routes.push({
      method: route.method ?? "POST",
      path: route.path!,
      pattern: new RegExp(`^${pattern}$`),
      key: path,
    });
  });
  return routes;
};

/** Methods the routes serve at `pathname` (prefix already stripped). */
export const allowedMethods = (routes: RestRoute[], pathname: string) =>
  routes.filter((r) => r.pattern.test(pathname)).map((r) => r.method);
