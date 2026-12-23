/**
 * The Drizzle schema keeps the shape of the Prisma client it replaced
 * (L4-10 removed Prisma; `bun run db:check` covers the database side):
 * the same tables, column order per table (row objects, and so API JSON,
 * keep that key order) and enum key order (z.enum / OpenAPI order). A
 * change here is a change to API output: make it on purpose.
 */
import { getTableColumns, isTable } from "drizzle-orm";
import { describe, expect, expectTypeOf, it } from "vitest";

import type * as T from "../src/types";
import * as enums from "../src/schema/enums";
import { relations } from "../src/schema/relations";
import * as schema from "../src/schema/schema";

// recorded from the Prisma client (`<Model>ScalarFieldEnum`, generated enums)
const COLUMNS = {
  user: [
    "id",
    "name",
    "email",
    "emailVerified",
    "image",
    "createdAt",
    "updatedAt",
    "role",
    "banned",
    "banReason",
    "banExpires",
    "referrerDomain",
  ],
  session: [
    "id",
    "expiresAt",
    "token",
    "createdAt",
    "updatedAt",
    "ipAddress",
    "userAgent",
    "impersonatedBy",
    "userId",
    "activeOrganizationId",
    "host",
  ],
  account: [
    "id",
    "accountId",
    "providerId",
    "userId",
    "accessToken",
    "refreshToken",
    "idToken",
    "accessTokenExpiresAt",
    "refreshTokenExpiresAt",
    "scope",
    "password",
    "createdAt",
    "updatedAt",
  ],
  verification: [
    "id",
    "identifier",
    "value",
    "expiresAt",
    "createdAt",
    "updatedAt",
  ],
  connection: [
    "id",
    "name",
    "type",
    "status",
    "statusDetails",
    "clientRedirectUrl",
    "config",
    "namespaceId",
    "createdAt",
    "updatedAt",
  ],
  document: [
    "id",
    "externalId",
    "name",
    "tenantId",
    "status",
    "error",
    "source",
    "config",
    "queuedAt",
    "preProcessingAt",
    "processingAt",
    "completedAt",
    "failedAt",
    "namespaceId",
    "ingestJobId",
    "workflowRunsIds",
    "documentProperties",
    "totalChunks",
    "totalTokens",
    "totalCharacters",
    "totalPages",
    "createdAt",
    "updatedAt",
  ],
  ingestJob: [
    "id",
    "tenantId",
    "externalId",
    "namespaceId",
    "status",
    "error",
    "name",
    "payload",
    "config",
    "queuedAt",
    "preProcessingAt",
    "processingAt",
    "completedAt",
    "failedAt",
    "workflowRunsIds",
    "createdAt",
    "updatedAt",
  ],
  namespace: [
    "id",
    "name",
    "slug",
    "organizationId",
    "embeddingConfig",
    "vectorStoreConfig",
    "fileStoreConfig",
    "demoId",
    "totalIngestJobs",
    "totalDocuments",
    "totalPages",
    "totalPlaygroundUsage",
    "keywordEnabled",
    "status",
    "createdAt",
    "updatedAt",
  ],
  hosting: [
    "id",
    "namespaceId",
    "title",
    "slug",
    "logo",
    "ogTitle",
    "ogDescription",
    "ogImage",
    "systemPrompt",
    "exampleQuestions",
    "citationMetadataPath",
    "welcomeMessage",
    "searchEnabled",
    "exampleSearchQueries",
    "rerankConfig",
    "llmConfig",
    "topK",
    "protected",
    "allowedEmails",
    "allowedEmailDomains",
    "createdAt",
    "updatedAt",
  ],
  domain: [
    "id",
    "slug",
    "verified",
    "lastChecked",
    "hostingId",
    "createdAt",
    "updatedAt",
  ],
  organization: [
    "id",
    "name",
    "slug",
    "logo",
    "metadata",
    "totalNamespaces",
    "totalDocuments",
    "totalIngestJobs",
    "totalPages",
    "deletedPages",
    "pagesLimit",
    "searchUsage",
    "searchLimit",
    "apiRatelimit",
    "plan",
    "stripeId",
    "billingCycleStart",
    "paymentFailedAt",
    "webhookEnabled",
    "status",
    "createdAt",
    "usageLastChecked",
  ],
  organizationApiKey: [
    "id",
    "key",
    "label",
    "createdAt",
    "updatedAt",
    "organizationId",
    "scope",
  ],
  member: ["id", "organizationId", "userId", "role", "createdAt"],
  invitation: [
    "id",
    "organizationId",
    "email",
    "role",
    "status",
    "expiresAt",
    "createdAt",
    "inviterId",
  ],
  webhook: [
    "id",
    "name",
    "url",
    "secret",
    "triggers",
    "consecutiveFailures",
    "lastFailedAt",
    "disabledAt",
    "createdAt",
    "updatedAt",
    "organizationId",
  ],
  namespaceWebhook: ["id", "namespaceId", "webhookId"],
} as const;

const ENUM_KEYS = {
  ConnectionStatus: ["PENDING", "CONNECTED", "FAILED", "REVOKED"],
  ConnectionType: ["NOTION", "GOOGLE_DRIVE", "DROPBOX", "ONE_DRIVE"],
  DocumentStatus: [
    "BACKLOG",
    "QUEUED",
    "QUEUED_FOR_RESYNC",
    "QUEUED_FOR_DELETE",
    "PRE_PROCESSING",
    "PROCESSING",
    "DELETING",
    "CANCELLING",
    "COMPLETED",
    "FAILED",
    "CANCELLED",
  ],
  IngestJobStatus: [
    "BACKLOG",
    "QUEUED",
    "QUEUED_FOR_RESYNC",
    "QUEUED_FOR_DELETE",
    "PRE_PROCESSING",
    "PROCESSING",
    "DELETING",
    "CANCELLING",
    "COMPLETED",
    "FAILED",
    "CANCELLED",
  ],
  NamespaceStatus: ["ACTIVE", "DELETING"],
  OrganizationStatus: ["ACTIVE", "DELETING"],
} as const;

const tables = Object.entries(schema).flatMap(([key, value]) =>
  isTable(value) ? [[key, value] as const] : [],
);

describe("Drizzle schema shape", () => {
  it("has one table per Prisma-era model", () => {
    expect(tables.map(([key]) => key).sort()).toEqual(
      Object.keys(COLUMNS).sort(),
    );
  });

  it.each(Object.entries(COLUMNS))("%s: columns in order", (key, columns) => {
    const table = (schema as Record<string, unknown>)[key];
    expect(Object.keys(getTableColumns(table as never))).toEqual(columns);
  });

  it("enum objects keep their key order; pgEnum gets the database order", () => {
    for (const [name, keys] of Object.entries(ENUM_KEYS)) {
      expect(Object.keys((enums as Record<string, object>)[name]!)).toEqual(
        keys,
      );
    }
    const dbOrders = Object.entries(enums).filter(([key]) =>
      key.endsWith("_DB_ORDER"),
    );
    expect(dbOrders).toHaveLength(Object.keys(ENUM_KEYS).length);
    for (const [, values] of dbOrders) {
      expect(new Set(values as readonly string[]).size).toBe(
        (values as readonly string[]).length,
      );
    }
  });

  it("defines relations for every table", () => {
    expect(Object.keys(relations).sort()).toEqual(
      tables.map(([key]) => key).sort(),
    );
  });
});

// Where Drizzle rows type differently from the Prisma rows they replaced
// (docs/ops/drizzle.md): readers coalesce NULL arrays with `?? []` and cast
// Webhook.triggers.
describe("row types", () => {
  it("text[] columns are nullable, Webhook.triggers is string[]", () => {
    expectTypeOf<T.Hosting["exampleQuestions"]>().toEqualTypeOf<
      string[] | null
    >();
    expectTypeOf<T.Hosting["exampleSearchQueries"]>().toEqualTypeOf<
      string[] | null
    >();
    expectTypeOf<T.Hosting["allowedEmails"]>().toEqualTypeOf<string[] | null>();
    expectTypeOf<T.Hosting["allowedEmailDomains"]>().toEqualTypeOf<
      string[] | null
    >();
    expectTypeOf<T.IngestJob["workflowRunsIds"]>().toEqualTypeOf<
      string[] | null
    >();
    expectTypeOf<T.Document["workflowRunsIds"]>().toEqualTypeOf<
      string[] | null
    >();
    expectTypeOf<T.Webhook["triggers"]>().toEqualTypeOf<string[]>();
  });
});
