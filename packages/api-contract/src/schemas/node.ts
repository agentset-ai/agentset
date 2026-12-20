import { z } from "zod/v4";

/**
 * A search result as documented. Search output is never validated against
 * it (B-12): `score` can be missing (keyword search), and reranked results
 * add a `rerankScore`.
 */
export const NodeSchema = z.object({
  id: z.string(),
  score: z.number().min(0).max(1).optional(),
  rerankScore: z.number().optional(),
  text: z.string().optional(),
  relationships: z.record(z.string(), z.any()).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
});
