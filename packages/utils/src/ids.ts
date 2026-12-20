const _prefixes = ["ns_", "user_", "org_", "job_", "doc_"] as const;

export type IdPrefix = (typeof _prefixes)[number];

export const prefixId = (id: string, prefix: IdPrefix) => {
  return id.startsWith(prefix) ? id : `${prefix}${id}`;
};

export const normalizeId = (id: string, prefix: IdPrefix) => {
  return id.startsWith(prefix) ? id.replace(prefix, "") : id;
};

const splitId = (id: string) => {
  const prefix = _prefixes.find((p) => id.startsWith(p));
  return prefix ? { prefix, raw: id.slice(prefix.length) } : { raw: id };
};

/**
 * Whether two ids name the same row when one may be prefixed (API outputs:
 * `ns_…`, `job_…`, `doc_…`) and the other raw (stored before the dashboard
 * moved to oRPC, database rows). Ids with two different prefixes never
 * match; a missing id matches nothing.
 */
export const sameId = (
  a: string | null | undefined,
  b: string | null | undefined,
) => {
  if (a == null || b == null) return false;
  const x = splitId(a);
  const y = splitId(b);
  return (
    x.raw === y.raw &&
    (x.prefix === undefined || y.prefix === undefined || x.prefix === y.prefix)
  );
};
