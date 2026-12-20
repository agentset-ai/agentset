import type { Document } from "@agentset/db/types";
import { drizzleDb } from "@agentset/db/client";
import { whereOf } from "@agentset/db/drizzle";

interface DocumentRef {
  documentId: string;
  namespaceId: string;
}

/** The namespace's document, or null. Reads by id ignore the tenant. */
export const getDocument = async ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Document | null> =>
  (await drizzleDb.query.document.findFirst({
    where: whereOf({ id: documentId, namespaceId }),
  })) ?? null;

/** Only the id and status of the namespace's document, or null. */
export const getDocumentStatus = async ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Pick<Document, "id" | "status"> | null> =>
  (await drizzleDb.query.document.findFirst({
    where: whereOf({ id: documentId, namespaceId }),
    columns: { id: true, status: true },
  })) ?? null;

/** Only the id, name and source of the namespace's document, or null. */
export const getDocumentSource = async ({
  documentId,
  namespaceId,
}: DocumentRef): Promise<Pick<Document, "id" | "name" | "source"> | null> =>
  (await drizzleDb.query.document.findFirst({
    where: whereOf({ id: documentId, namespaceId }),
    columns: { id: true, name: true, source: true },
  })) ?? null;
