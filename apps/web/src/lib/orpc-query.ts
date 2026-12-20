import type { QueryKey } from "@tanstack/react-query";

/**
 * The organization part of a query on an organization-level procedure
 * (X-2): `x-organization-id` through the client context, and the
 * organization in the query key, which leaves the client context out.
 *
 *   useQuery(utils.queryOptions(organizationQuery(utils, organization.id)))
 */
export const organizationQuery = <TKey extends QueryKey>(
  utils: { queryKey: (options?: { queryKey?: QueryKey }) => TKey },
  organizationId: string,
) => ({
  context: { organizationId },
  queryKey: utils.queryKey({
    queryKey: [...utils.queryKey(), organizationId],
  }),
});

/**
 * `organizationQuery` for a procedure with an input: the input goes to the
 * call and into the key, so each input caches on its own.
 *
 *   useQuery(utils.queryOptions(organizationInputQuery(utils, organization.id, { webhookId })))
 */
export const organizationInputQuery = <TInput, TKey extends QueryKey>(
  utils: {
    queryKey: (options: { input: TInput; queryKey?: QueryKey }) => TKey;
  },
  organizationId: string,
  input: TInput,
) => ({
  input,
  context: { organizationId },
  queryKey: utils.queryKey({
    input,
    queryKey: [...utils.queryKey({ input }), organizationId],
  }),
});
