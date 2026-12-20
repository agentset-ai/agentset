import { z } from "zod/v4";

import { normalizeId } from "@agentset/utils";

/**
 * Id inputs of the tRPC routers. Features moved to oRPC hand out prefixed
 * ids (`ns_…`, `job_…`, `doc_…`) while the rest of the dashboard still
 * calls tRPC, so every id input takes either form and the procedure sees
 * the raw id the database stores (L2-11, until L2-15 deletes tRPC).
 */
export const namespaceIdInput = z
  .string()
  .transform((id) => normalizeId(id, "ns_"));

export const jobIdInput = z.string().transform((id) => normalizeId(id, "job_"));

export const documentIdInput = z
  .string()
  .transform((id) => normalizeId(id, "doc_"));
