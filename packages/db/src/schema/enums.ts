// `@agentset/db/enums`, browser-safe: no drizzle imports. Replaces the
// Prisma-generated `generated/enums.ts` everywhere outside packages/db.
//
// Object key order = Prisma schema order (keeps `z.enum(DocumentStatus)` /
// OpenAPI enum order identical to today). The *_DB_ORDER tuples are the
// physical Postgres enum order (ALTER TYPE ... ADD VALUE appends), and MUST be
// what pgEnum() receives so drizzle-kit sees no diff.

export const ConnectionType = {
  NOTION: "NOTION",
  GOOGLE_DRIVE: "GOOGLE_DRIVE",
  DROPBOX: "DROPBOX",
  ONE_DRIVE: "ONE_DRIVE",
} as const;
export type ConnectionType =
  (typeof ConnectionType)[keyof typeof ConnectionType];
export const CONNECTION_TYPE_DB_ORDER = [
  "NOTION",
  "GOOGLE_DRIVE",
  "DROPBOX",
  "ONE_DRIVE",
] as const;

export const ConnectionStatus = {
  PENDING: "PENDING",
  CONNECTED: "CONNECTED",
  FAILED: "FAILED",
  REVOKED: "REVOKED",
} as const;
export type ConnectionStatus =
  (typeof ConnectionStatus)[keyof typeof ConnectionStatus];
export const CONNECTION_STATUS_DB_ORDER = [
  "PENDING",
  "CONNECTED",
  "FAILED",
  "REVOKED",
] as const;

export const DocumentStatus = {
  BACKLOG: "BACKLOG",
  QUEUED: "QUEUED",
  QUEUED_FOR_RESYNC: "QUEUED_FOR_RESYNC",
  QUEUED_FOR_DELETE: "QUEUED_FOR_DELETE",
  PRE_PROCESSING: "PRE_PROCESSING",
  PROCESSING: "PROCESSING",
  DELETING: "DELETING",
  CANCELLING: "CANCELLING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED",
} as const;
export type DocumentStatus =
  (typeof DocumentStatus)[keyof typeof DocumentStatus];
export const DOCUMENT_STATUS_DB_ORDER = [
  "BACKLOG",
  "QUEUED",
  "PRE_PROCESSING",
  "PROCESSING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "QUEUED_FOR_RESYNC",
  "QUEUED_FOR_DELETE",
  "DELETING",
  "CANCELLING",
] as const;

export const IngestJobStatus = {
  BACKLOG: "BACKLOG",
  QUEUED: "QUEUED",
  QUEUED_FOR_RESYNC: "QUEUED_FOR_RESYNC",
  QUEUED_FOR_DELETE: "QUEUED_FOR_DELETE",
  PRE_PROCESSING: "PRE_PROCESSING",
  PROCESSING: "PROCESSING",
  DELETING: "DELETING",
  CANCELLING: "CANCELLING",
  COMPLETED: "COMPLETED",
  FAILED: "FAILED",
  CANCELLED: "CANCELLED",
} as const;
export type IngestJobStatus =
  (typeof IngestJobStatus)[keyof typeof IngestJobStatus];
export const INGEST_JOB_STATUS_DB_ORDER = [
  "QUEUED",
  "PRE_PROCESSING",
  "PROCESSING",
  "COMPLETED",
  "FAILED",
  "CANCELLED",
  "BACKLOG",
  "QUEUED_FOR_RESYNC",
  "QUEUED_FOR_DELETE",
  "DELETING",
  "CANCELLING",
] as const;

export const NamespaceStatus = {
  ACTIVE: "ACTIVE",
  DELETING: "DELETING",
} as const;
export type NamespaceStatus =
  (typeof NamespaceStatus)[keyof typeof NamespaceStatus];
export const NAMESPACE_STATUS_DB_ORDER = ["ACTIVE", "DELETING"] as const;

export const OrganizationStatus = {
  ACTIVE: "ACTIVE",
  DELETING: "DELETING",
} as const;
export type OrganizationStatus =
  (typeof OrganizationStatus)[keyof typeof OrganizationStatus];
export const ORGANIZATION_STATUS_DB_ORDER = ["ACTIVE", "DELETING"] as const;
