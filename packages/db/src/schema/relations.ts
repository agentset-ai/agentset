// Relations v2 (drizzle-orm 1.0.0-rc.6, RQBv2). Keys mirror every Prisma
// relation field name, so `include`/`select: { rel: ... }` maps 1:1 to
// `with: { rel: ... }`, and Prisma relation filters (`members: { some: ... }`,
// `organization: { webhookEnabled: true }`, `domain: { slug }`) map to RQBv2
// relation filters (`members: { userId }`, `organization: { webhookEnabled: true }`).
//
// `optional: false` on FK-side one() relations makes the result type
// non-nullable (all FK columns here are NOT NULL). Reverse 1:1 relations
// (namespace.hosting, hosting.domain) stay optional (nullable), like Prisma.
import { defineRelations } from "drizzle-orm";

import * as schema from "./schema";

export const relations = defineRelations(schema, (r) => ({
  user: {
    sessions: r.many.session(),
    accounts: r.many.account(),
    members: r.many.member(),
    // Prisma: User.invitations Invitation[] (as inviter)
    invitations: r.many.invitation(),
  },
  session: {
    user: r.one.user({
      from: r.session.userId,
      to: r.user.id,
      optional: false,
    }),
  },
  account: {
    user: r.one.user({
      from: r.account.userId,
      to: r.user.id,
      optional: false,
    }),
  },
  organization: {
    members: r.many.member(),
    invitations: r.many.invitation(),
    namespaces: r.many.namespace(),
    apiKeys: r.many.organizationApiKey(),
    webhooks: r.many.webhook(),
  },
  organizationApiKey: {
    organization: r.one.organization({
      from: r.organizationApiKey.organizationId,
      to: r.organization.id,
      optional: false,
    }),
  },
  member: {
    organization: r.one.organization({
      from: r.member.organizationId,
      to: r.organization.id,
      optional: false,
    }),
    user: r.one.user({ from: r.member.userId, to: r.user.id, optional: false }),
  },
  invitation: {
    organization: r.one.organization({
      from: r.invitation.organizationId,
      to: r.organization.id,
      optional: false,
    }),
    // Prisma relation field name is `user` (the inviter)
    user: r.one.user({
      from: r.invitation.inviterId,
      to: r.user.id,
      optional: false,
    }),
  },
  namespace: {
    organization: r.one.organization({
      from: r.namespace.organizationId,
      to: r.organization.id,
      optional: false,
    }),
    connections: r.many.connection(),
    ingestJobs: r.many.ingestJob(),
    documents: r.many.document(),
    // Prisma: Namespace.webhooks NamespaceWebhook[] (join rows)
    webhooks: r.many.namespaceWebhook(),
    // 1:1 optional (Hosting.namespaceId is unique)
    hosting: r.one.hosting({ from: r.namespace.id, to: r.hosting.namespaceId }),
  },
  hosting: {
    namespace: r.one.namespace({
      from: r.hosting.namespaceId,
      to: r.namespace.id,
      optional: false,
    }),
    // 1:1 optional (Domain.hostingId is unique)
    domain: r.one.domain({ from: r.hosting.id, to: r.domain.hostingId }),
  },
  domain: {
    hosting: r.one.hosting({
      from: r.domain.hostingId,
      to: r.hosting.id,
      optional: false,
    }),
  },
  connection: {
    namespace: r.one.namespace({
      from: r.connection.namespaceId,
      to: r.namespace.id,
      optional: false,
    }),
  },
  ingestJob: {
    namespace: r.one.namespace({
      from: r.ingestJob.namespaceId,
      to: r.namespace.id,
      optional: false,
    }),
    documents: r.many.document(),
  },
  document: {
    namespace: r.one.namespace({
      from: r.document.namespaceId,
      to: r.namespace.id,
      optional: false,
    }),
    ingestJob: r.one.ingestJob({
      from: r.document.ingestJobId,
      to: r.ingestJob.id,
      optional: false,
    }),
  },
  webhook: {
    organization: r.one.organization({
      from: r.webhook.organizationId,
      to: r.organization.id,
      optional: false,
    }),
    // Prisma: Webhook.namespaces NamespaceWebhook[] (join rows; get-webhooks.ts selects namespaces.namespaceId)
    namespaces: r.many.namespaceWebhook(),
  },
  namespaceWebhook: {
    namespace: r.one.namespace({
      from: r.namespaceWebhook.namespaceId,
      to: r.namespace.id,
      optional: false,
    }),
    webhook: r.one.webhook({
      from: r.namespaceWebhook.webhookId,
      to: r.webhook.id,
      optional: false,
    }),
  },
}));
