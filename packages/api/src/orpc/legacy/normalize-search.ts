/**
 * Keys whose repeated values add up instead (B-10): `statuses=A&statuses=B`
 * reads as `statuses=A,B`, the CSV the schema splits. The Python SDK sends
 * repeated keys, the TS SDK a CSV.
 */
const LIST_KEYS = new Set(["statuses"]);

/**
 * Legacy `getSearchParams`: a flat map where the last value of a key wins
 * (except LIST_KEYS) and keys are taken literally (no bracket notation).
 * oRPC's codec parses brackets into arrays and objects, so it gets a query
 * with one value per key and no bracket keys. Dropping bracket keys changes
 * nothing: no public query schema has one, and legacy strips unknown keys.
 */
export function legacyNormalizeSearch(search: string): string {
  const flat = new Map<string, string>();
  new URLSearchParams(search).forEach((value, key) => {
    const previous = flat.get(key);
    // keep the position of the last occurrence
    flat.delete(key);
    flat.set(
      key,
      previous !== undefined && LIST_KEYS.has(key)
        ? `${previous},${value}`
        : value,
    );
  });

  const out = new URLSearchParams();
  for (const [key, value] of flat) {
    if (key !== "" && !/[[\]]/.test(key)) out.append(key, value);
  }
  const query = out.toString();
  return query ? `?${query}` : "";
}
