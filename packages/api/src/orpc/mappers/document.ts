import type { Document } from "@agentset/db";
import { prefixId } from "@agentset/utils";

/** A document as the public procedures return it: prefixed ids. */
export const toDocumentOutput = <T extends Document>(document: T): T => ({
  ...document,
  id: prefixId(document.id, "doc_"),
  ingestJobId: prefixId(document.ingestJobId, "job_"),
});
