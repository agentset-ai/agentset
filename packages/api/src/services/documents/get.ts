import type { Document } from "@agentset/db/types";
import { db } from "@agentset/db/client";

interface DocumentRef {
  documentId: string;
  namespaceId: string;
}

/** The namespace's document, or null. Reads by id ignore the tenant. */
export const getDocument = ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Document | null> =>
  db.document.findUnique({
    where: { id: documentId, namespaceId },
  });

/** Only the id and status of the namespace's document, or null. */
export const getDocumentStatus = ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Pick<Document, "id" | "status"> | null> =>
  db.document.findUnique({
    where: { id: documentId, namespaceId },
    select: { id: true, status: true },
  });

/** Only the id, name and source of the namespace's document, or null. */
export const getDocumentSource = ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Pick<Document, "id" | "name" | "source"> | null> =>
  db.document.findUnique({
    where: { id: documentId, namespaceId },
    select: { id: true, name: true, source: true },
  });
