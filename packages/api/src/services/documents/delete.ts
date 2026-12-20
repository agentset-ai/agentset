import { waitUntil } from "@vercel/functions";

import { db } from "@agentset/db/client";
import { DocumentStatus } from "@agentset/db/enums";
import { triggerDeleteDocument } from "@agentset/jobs";

import { emitDocumentWebhook } from "../../webhook/emit";

export const deleteDocument = async ({
  documentId,
  organizationId,
}: {
  documentId: string;
  organizationId: string;
}) => {
  const updatedDoc = await db.document.update({
    where: { id: documentId },
    data: {
      status: DocumentStatus.QUEUED_FOR_DELETE,
    },
  });

  const handle = await triggerDeleteDocument({
    documentId: updatedDoc.id,
    updateCounters: true,
  });

  await db.document.update({
    where: { id: updatedDoc.id },
    data: {
      workflowRunsIds: { push: handle.id },
    },
  });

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
