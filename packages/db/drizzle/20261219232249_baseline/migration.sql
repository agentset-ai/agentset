CREATE TYPE "ConnectionStatus" AS ENUM('PENDING', 'CONNECTED', 'FAILED', 'REVOKED');--> statement-breakpoint
CREATE TYPE "ConnectionType" AS ENUM('NOTION', 'GOOGLE_DRIVE', 'DROPBOX', 'ONE_DRIVE');--> statement-breakpoint
CREATE TYPE "DocumentStatus" AS ENUM('BACKLOG', 'QUEUED', 'PRE_PROCESSING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED', 'QUEUED_FOR_RESYNC', 'QUEUED_FOR_DELETE', 'DELETING', 'CANCELLING');--> statement-breakpoint
CREATE TYPE "IngestJobStatus" AS ENUM('QUEUED', 'PRE_PROCESSING', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED', 'BACKLOG', 'QUEUED_FOR_RESYNC', 'QUEUED_FOR_DELETE', 'DELETING', 'CANCELLING');--> statement-breakpoint
CREATE TYPE "NamespaceStatus" AS ENUM('ACTIVE', 'DELETING');--> statement-breakpoint
CREATE TYPE "OrganizationStatus" AS ENUM('ACTIVE', 'DELETING');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY,
	"accountId" text NOT NULL,
	"providerId" text NOT NULL,
	"userId" text NOT NULL,
	"accessToken" text,
	"refreshToken" text,
	"idToken" text,
	"accessTokenExpiresAt" timestamp(3),
	"refreshTokenExpiresAt" timestamp(3),
	"scope" text,
	"password" text,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connection" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"type" "ConnectionType" NOT NULL,
	"status" "ConnectionStatus" DEFAULT 'PENDING'::"ConnectionStatus" NOT NULL,
	"statusDetails" text,
	"clientRedirectUrl" text,
	"config" jsonb,
	"namespaceId" text NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document" (
	"id" text PRIMARY KEY,
	"externalId" text,
	"name" text,
	"tenantId" text,
	"status" "DocumentStatus" DEFAULT 'BACKLOG'::"DocumentStatus" NOT NULL,
	"error" text,
	"source" jsonb NOT NULL,
	"config" jsonb,
	"queuedAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP,
	"preProcessingAt" timestamp(3),
	"processingAt" timestamp(3),
	"completedAt" timestamp(3),
	"failedAt" timestamp(3),
	"namespaceId" text NOT NULL,
	"ingestJobId" text NOT NULL,
	"workflowRunsIds" text[] DEFAULT ARRAY[]::text[],
	"documentProperties" jsonb,
	"totalChunks" integer DEFAULT 0 NOT NULL,
	"totalTokens" integer DEFAULT 0 NOT NULL,
	"totalCharacters" integer DEFAULT 0 NOT NULL,
	"totalPages" double precision DEFAULT 0.0 NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "Domain" (
	"id" text PRIMARY KEY,
	"slug" text NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"lastChecked" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"hostingId" text NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "Hosting" (
	"id" text PRIMARY KEY,
	"namespaceId" text NOT NULL,
	"title" text,
	"slug" text,
	"logo" text,
	"ogTitle" text,
	"ogDescription" text,
	"ogImage" text,
	"systemPrompt" text,
	"exampleQuestions" text[] DEFAULT ARRAY[]::text[],
	"citationMetadataPath" text,
	"welcomeMessage" text,
	"searchEnabled" boolean DEFAULT true NOT NULL,
	"exampleSearchQueries" text[] DEFAULT ARRAY[]::text[],
	"rerankConfig" jsonb,
	"llmConfig" jsonb,
	"topK" integer DEFAULT 50 NOT NULL,
	"protected" boolean DEFAULT true NOT NULL,
	"allowedEmails" text[] DEFAULT ARRAY[]::text[],
	"allowedEmailDomains" text[] DEFAULT ARRAY[]::text[],
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingest_job" (
	"id" text PRIMARY KEY,
	"tenantId" text,
	"externalId" text,
	"namespaceId" text NOT NULL,
	"status" "IngestJobStatus" DEFAULT 'BACKLOG'::"IngestJobStatus" NOT NULL,
	"error" text,
	"name" text,
	"payload" jsonb NOT NULL,
	"config" jsonb,
	"queuedAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP,
	"preProcessingAt" timestamp(3),
	"processingAt" timestamp(3),
	"completedAt" timestamp(3),
	"failedAt" timestamp(3),
	"workflowRunsIds" text[] DEFAULT ARRAY[]::text[],
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitation" (
	"id" text PRIMARY KEY,
	"organizationId" text NOT NULL,
	"email" text NOT NULL,
	"role" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expiresAt" timestamp(3) NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"inviterId" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member" (
	"id" text PRIMARY KEY,
	"organizationId" text NOT NULL,
	"userId" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"createdAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "namespace" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"organizationId" text NOT NULL,
	"embeddingConfig" jsonb,
	"vectorStoreConfig" jsonb,
	"fileStoreConfig" jsonb,
	"demoId" text,
	"totalIngestJobs" integer DEFAULT 0 NOT NULL,
	"totalDocuments" integer DEFAULT 0 NOT NULL,
	"totalPages" double precision DEFAULT 0.0 NOT NULL,
	"totalPlaygroundUsage" integer DEFAULT 0 NOT NULL,
	"keywordEnabled" boolean DEFAULT false NOT NULL,
	"status" "NamespaceStatus" DEFAULT 'ACTIVE'::"NamespaceStatus" NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "NamespaceWebhook" (
	"id" text PRIMARY KEY,
	"namespaceId" text NOT NULL,
	"webhookId" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"metadata" text,
	"totalNamespaces" integer DEFAULT 0 NOT NULL,
	"totalDocuments" integer DEFAULT 0 NOT NULL,
	"totalIngestJobs" integer DEFAULT 0 NOT NULL,
	"totalPages" double precision DEFAULT 0.0 NOT NULL,
	"deletedPages" double precision DEFAULT 0.0 NOT NULL,
	"pagesLimit" integer DEFAULT 1000 NOT NULL,
	"searchUsage" integer DEFAULT 0 NOT NULL,
	"searchLimit" integer DEFAULT 10000 NOT NULL,
	"apiRatelimit" integer DEFAULT 60 NOT NULL,
	"plan" text DEFAULT 'free' NOT NULL,
	"stripeId" text,
	"billingCycleStart" integer,
	"paymentFailedAt" timestamp(3),
	"webhookEnabled" boolean DEFAULT false NOT NULL,
	"status" "OrganizationStatus" DEFAULT 'ACTIVE'::"OrganizationStatus" NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"usageLastChecked" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE "OrganizationApiKey" (
	"id" text PRIMARY KEY,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL,
	"organizationId" text NOT NULL,
	"scope" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY,
	"expiresAt" timestamp(3) NOT NULL,
	"token" text NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL,
	"ipAddress" text,
	"userAgent" text,
	"impersonatedBy" text,
	"userId" text NOT NULL,
	"activeOrganizationId" text,
	"host" text
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"emailVerified" boolean DEFAULT false NOT NULL,
	"image" text,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL,
	"role" text,
	"banned" boolean DEFAULT false,
	"banReason" text,
	"banExpires" timestamp(3),
	"referrerDomain" text
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expiresAt" timestamp(3) NOT NULL,
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "Webhook" (
	"id" text PRIMARY KEY,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"secret" text NOT NULL,
	"triggers" jsonb NOT NULL,
	"consecutiveFailures" integer DEFAULT 0 NOT NULL,
	"lastFailedAt" timestamp(3),
	"disabledAt" timestamp(3),
	"createdAt" timestamp(3) DEFAULT CURRENT_TIMESTAMP NOT NULL,
	"updatedAt" timestamp(3) NOT NULL,
	"organizationId" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "account_userId_idx" ON "account" ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "document_namespaceId_externalId_key" ON "document" ("namespaceId","externalId");--> statement-breakpoint
CREATE INDEX "document_namespaceId_createdAt_id_idx" ON "document" ("namespaceId","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "document_namespaceId_status_createdAt_id_idx" ON "document" ("namespaceId","status","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "document_namespaceId_tenantId_createdAt_id_idx" ON "document" ("namespaceId","tenantId","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "document_ingestJobId_createdAt_id_idx" ON "document" ("ingestJobId","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "document_ingestJobId_status_createdAt_id_idx" ON "document" ("ingestJobId","status","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "document_ingestJobId_tenantId_createdAt_id_idx" ON "document" ("ingestJobId","tenantId","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE UNIQUE INDEX "Domain_slug_key" ON "Domain" ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "Domain_hostingId_key" ON "Domain" ("hostingId");--> statement-breakpoint
CREATE INDEX "Domain_lastChecked_idx" ON "Domain" ("lastChecked");--> statement-breakpoint
CREATE UNIQUE INDEX "Hosting_namespaceId_key" ON "Hosting" ("namespaceId");--> statement-breakpoint
CREATE UNIQUE INDEX "Hosting_slug_key" ON "Hosting" ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "ingest_job_namespaceId_externalId_key" ON "ingest_job" ("namespaceId","externalId");--> statement-breakpoint
CREATE INDEX "ingest_job_namespaceId_createdAt_id_idx" ON "ingest_job" ("namespaceId","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "ingest_job_namespaceId_status_createdAt_id_idx" ON "ingest_job" ("namespaceId","status","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "ingest_job_namespaceId_tenantId_createdAt_id_idx" ON "ingest_job" ("namespaceId","tenantId","createdAt" DESC,"id" DESC);--> statement-breakpoint
CREATE INDEX "invitation_organizationId_idx" ON "invitation" ("organizationId");--> statement-breakpoint
CREATE INDEX "invitation_email_idx" ON "invitation" ("email");--> statement-breakpoint
CREATE UNIQUE INDEX "member_organizationId_userId_key" ON "member" ("organizationId","userId");--> statement-breakpoint
CREATE INDEX "member_userId_idx" ON "member" ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "namespace_organizationId_slug_key" ON "namespace" ("organizationId","slug");--> statement-breakpoint
CREATE INDEX "namespace_status_idx" ON "namespace" ("status");--> statement-breakpoint
CREATE INDEX "namespace_organizationId_status_idx" ON "namespace" ("organizationId","status");--> statement-breakpoint
CREATE UNIQUE INDEX "NamespaceWebhook_namespaceId_webhookId_key" ON "NamespaceWebhook" ("namespaceId","webhookId");--> statement-breakpoint
CREATE INDEX "NamespaceWebhook_webhookId_idx" ON "NamespaceWebhook" ("webhookId");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_slug_key" ON "organization" ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "organization_stripeId_key" ON "organization" ("stripeId");--> statement-breakpoint
CREATE INDEX "organization_usageLastChecked_idx" ON "organization" ("usageLastChecked");--> statement-breakpoint
CREATE INDEX "organization_status_idx" ON "organization" ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "OrganizationApiKey_key_key" ON "OrganizationApiKey" ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "session_token_key" ON "session" ("token");--> statement-breakpoint
CREATE INDEX "session_userId_idx" ON "session" ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "user_email_key" ON "user" ("email");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");--> statement-breakpoint
CREATE INDEX "Webhook_organizationId_idx" ON "Webhook" ("organizationId");--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "connection" ADD CONSTRAINT "connection_namespaceId_fkey" FOREIGN KEY ("namespaceId") REFERENCES "namespace"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_namespaceId_fkey" FOREIGN KEY ("namespaceId") REFERENCES "namespace"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "document" ADD CONSTRAINT "document_ingestJobId_fkey" FOREIGN KEY ("ingestJobId") REFERENCES "ingest_job"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Domain" ADD CONSTRAINT "Domain_hostingId_fkey" FOREIGN KEY ("hostingId") REFERENCES "Hosting"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Hosting" ADD CONSTRAINT "Hosting_namespaceId_fkey" FOREIGN KEY ("namespaceId") REFERENCES "namespace"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "ingest_job" ADD CONSTRAINT "ingest_job_namespaceId_fkey" FOREIGN KEY ("namespaceId") REFERENCES "namespace"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "namespace" ADD CONSTRAINT "namespace_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "NamespaceWebhook" ADD CONSTRAINT "NamespaceWebhook_namespaceId_fkey" FOREIGN KEY ("namespaceId") REFERENCES "namespace"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "NamespaceWebhook" ADD CONSTRAINT "NamespaceWebhook_webhookId_fkey" FOREIGN KEY ("webhookId") REFERENCES "Webhook"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "OrganizationApiKey" ADD CONSTRAINT "OrganizationApiKey_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;--> statement-breakpoint
ALTER TABLE "Webhook" ADD CONSTRAINT "Webhook_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;