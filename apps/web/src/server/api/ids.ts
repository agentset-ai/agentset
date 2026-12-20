import { z } from "zod/v4";

import { normalizeId } from "@agentset/utils";

/**
 * Id inputs of the tRPC routers. Features moved to oRPC hand out prefixed
 * namespace ids (`ns_…`) while the rest of the dashboard still calls tRPC,
 * so the input takes either form and the procedure sees the raw id the
 * database stores (L2-11, until L2-15 deletes tRPC).
 */
export const namespaceIdInput = z
  .string()
  .transform((id) => normalizeId(id, "ns_"));
