import { apiKeys } from "./api-keys";
import { billing } from "./billing";
import { domains } from "./domains";
import { namespaces } from "./namespaces";
import { organizations } from "./organizations";
import { webhooks } from "./webhooks";

/**
 * The internal (dashboard-only) procedures, built with `internal`
 * (orpc/internal.ts) and served over RPC only. Each dashboard PR adds its
 * feature here as `<feature>: { ... }` from `./<feature>.ts` (L2-12
 * organizations, namespaces, apiKeys; L2-13 ingest jobs, documents,
 * uploads, hosting, domains; L2-14 billing, webhooks) with a G-authz row
 * per procedure (test/authz/rows.ts).
 */
export const internalRouter = {
  organizations,
  namespaces,
  apiKeys,
  domains,
  billing,
  webhooks,
};
