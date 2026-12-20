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
