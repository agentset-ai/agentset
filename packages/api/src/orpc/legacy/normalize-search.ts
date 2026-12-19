/**
 * Legacy `getSearchParams`: a flat map where the last value of a key wins and
 * keys are taken literally (no bracket notation). oRPC's codec parses
 * brackets into arrays and objects, so it gets a query with one value per key
 * and no bracket keys. Dropping bracket keys changes nothing: no public query
 * schema has one, and legacy strips unknown keys.
 */
export function legacyNormalizeSearch(search: string): string {
  const flat = new Map<string, string>();
  new URLSearchParams(search).forEach((value, key) => {
    // keep the position of the last occurrence
    flat.delete(key);
    flat.set(key, value);
  });

  const out = new URLSearchParams();
  for (const [key, value] of flat) {
    if (key !== "" && !/[[\]]/.test(key)) out.append(key, value);
  }
  const query = out.toString();
  return query ? `?${query}` : "";
}
