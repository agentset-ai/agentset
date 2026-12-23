import { waitUntil } from "@vercel/functions";
import { eq } from "drizzle-orm";

import {
  arrayAppend,
  document as documentTable,
  updateOrThrow,
} from "@agentset/db";
import { db } from "@agentset/db/client";
import { DocumentStatus } from "@agentset/db/enums";
import { triggerDeleteDocument } from "@agentset/jobs";

import { emitDocumentWebhook } from "../../webhook/emit";

/** A missing document (a race with its deletion) → 404 (NotFoundError). */
export const deleteDocument = async ({
  documentId,
  organizationId,
}: {
  documentId: string;
  organizationId: string;
}) => {
  const updatedDoc = await updateOrThrow(
    db
      .update(documentTable)
      .set({ status: DocumentStatus.QUEUED_FOR_DELETE })
      .where(eq(documentTable.id, documentId))
      .returning(),
    "Document not found",
  );

  const handle = await triggerDeleteDocument({
    documentId: updatedDoc.id,
    updateCounters: true,
  });

  await updateOrThrow(
    db
      .update(documentTable)
      .set({
        workflowRunsIds: arrayAppend(documentTable.workflowRunsIds, handle.id),
      })
      .where(eq(documentTable.id, updatedDoc.id))
      .returning({ id: documentTable.id }),
    "Document not found",
  );

  waitUntil(
    emitDocumentWebhook({
      trigger: "document.queued_for_deletion",
      document: {
        ...updatedDoc,
        organizationId,
      },
    }),
  );

  return updatedDoc;
};
