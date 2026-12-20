import type { Document } from "@agentset/db/types";
import type { DocumentProperties } from "@agentset/validation";
import { prefixId } from "@agentset/utils";
import { documentPropertiesSchema } from "@agentset/validation";

/**
 * B-3: the stored `documentProperties` as `properties`, or null when they
 * don't read as `{ fileSize, mimeType }` (the writers' shapes are not all
 * checked).
 */
const propertiesOf = (value: unknown): DocumentProperties | null => {
  const parsed = documentPropertiesSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
};

/** A document as the public procedures return it: prefixed ids, `properties`. */
export const toDocumentOutput = <T extends Document>(document: T) => ({
  ...document,
  id: prefixId(document.id, "doc_"),
  ingestJobId: prefixId(document.ingestJobId, "job_"),
  properties: propertiesOf(document.documentProperties),
});
