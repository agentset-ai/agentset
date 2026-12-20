/**
 * The internal (dashboard-only) procedures, built with `internal`
 * (orpc/internal.ts) and served over RPC only. Each dashboard PR adds its
 * feature here as `<feature>: { ... }` from `./<feature>.ts` (L2-12
 * organization, namespace, apiKey, search; L2-13 ingest jobs, documents,
 * uploads, hosting, domains; L2-14 billing, webhooks) with a G-authz row
 * per procedure (test/authz/rows.ts).
 */
export const internalRouter = {};
