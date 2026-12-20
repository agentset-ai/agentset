import type { Document } from "@agentset/db/types";
import { whereOf } from "@agentset/db";
import { db } from "@agentset/db/client";

interface DocumentRef {
  documentId: string;
  namespaceId: string;
}

/** The namespace's document, or null. Reads by id ignore the tenant. */
export const getDocument = async ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Document | null> =>
  (await db.query.document.findFirst({
    where: whereOf({ id: documentId, namespaceId }),
  })) ?? null;

/** Only the id and status of the namespace's document, or null. */
export const getDocumentStatus = async ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Pick<Document, "id" | "status"> | null> =>
  (await db.query.document.findFirst({
    where: whereOf({ id: documentId, namespaceId }),
    columns: { id: true, status: true },
  })) ?? null;

/** Only the id, name and source of the namespace's document, or null. */
export const getDocumentSource = async ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Pick<Document, "id" | "name" | "source"> | null> =>
  (await db.query.document.findFirst({
    where: whereOf({ id: documentId, namespaceId }),
    columns: { id: true, name: true, source: true },
  })) ?? null;
