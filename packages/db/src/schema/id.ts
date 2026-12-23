// Client-side ids for the app tables' `id` columns (no DB default), set by
// the schema's $defaultFn on insert. New ids are cuid2 (X-15, L4-11): 24
// chars, a letter then base36, not time-ordered. Rows created before L4-11
// keep their cuid v1 ids ("c" + 24 chars). Ids are opaque everywhere: nothing
// parses or validates the shape (only prefixId/normalizeId string prefixes in
// @agentset/utils), and keyset pagination orders by createdAt first, id only
// as the tie-break.
export { createId } from "@paralleldrive/cuid2";
