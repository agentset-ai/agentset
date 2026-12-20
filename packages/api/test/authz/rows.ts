/**
 * One G-authz row per procedure of the app router (src/router): who may
 * call it and with which input. authz.test.ts fails for a procedure
 * without a row, a row without a procedure, and a row whose minRole or
 * scope differs from the procedure's.
 *
 * P1–P8 (L2-06), P9–P25 (L2-07), I1–I13 (L2-12), I20–I23 (L2-13),
 * I14–I19 and I24–I32 (L2-14).
 */
import { getTestPool } from "@agentset/test-utils";
import { s3Fake, stripeFake, vercelApiFake } from "@agentset/test-utils/fakes";

import type { Rows } from "./matrix";
import type { Seeder } from "./world";
import { DEFAULT_API_KEY, VECTOR_STORE_KEY, WORLD } from "./world";

const namespaceInput = ({ namespaceId }: { namespaceId: string }) => ({
  namespaceId,
});

/** The world's CRAWL job: outputs carrying it must mask the header (S-8). */
const jobInput = (ids: { namespaceId: string }) => ({
  ...namespaceInput(ids),
  jobId: `job_${WORLD.crawlJob}`,
});

const DOCUMENT = "authzdoc";
/** S3_BUCKET of the harness env. */
const DOCUMENT_BUCKET = "agentset-test";

const documentInput = (ids: { namespaceId: string }) => ({
  ...namespaceInput(ids),
  documentId: `doc_${DOCUMENT}`,
});

/** A COMPLETED managed-file document of the world's namespace, with its chunks file. */
const seedDocument = async (seed: Seeder) => {
  await seed.document({
    id: DOCUMENT,
    namespaceId: WORLD.namespace,
    ingestJobId: WORLD.crawlJob,
    name: "authz.pdf",
    source: {
      type: "MANAGED_FILE",
      key: `namespaces/${WORLD.namespace}/authz.pdf`,
    },
  });
  s3Fake.put(
    DOCUMENT_BUCKET,
    `namespaces/${WORLD.namespace}/documents/${DOCUMENT}/chunks.json`,
    "[]",
    "application/json",
  );
};

const seedHosting = (seed: Seeder) =>
  seed.hosting({ namespaceId: WORLD.namespace, title: "Authz hosting" });

const DOMAIN = "docs.authz.example.test";

/** The hosting with a custom domain, verified on the Vercel project. */
const seedDomain = async (seed: Seeder) => {
  const hosting = await seedHosting(seed);
  await seed.domain({ hostingId: hosting.id, slug: DOMAIN });
  vercelApiFake.domains.set(DOMAIN, { verified: true });
};

/** The organization's default key, which only admins may read. */
const seedDefaultApiKey = (seed: Seeder) =>
  seed.organizationApiKey({
    organizationId: WORLD.org,
    key: DEFAULT_API_KEY,
    label: "Default API Key",
  });

const DELETED_API_KEY = "authzkeydel";

const seedDeletableApiKey = (seed: Seeder) =>
  seed.organizationApiKey({
    id: DELETED_API_KEY,
    organizationId: WORLD.org,
    key: "agentset_authzkeydel0006",
  });

const orgSlugInput = ({ organizationSlug }: { organizationSlug: string }) => ({
  orgSlug: organizationSlug,
});

const UPLOAD = {
  fileName: "authz.md",
  contentType: "text/markdown",
  fileSize: 16,
};

/**
 * The organization as a Stripe customer with an active subscription, a
 * card and an invoice (the Stripe fake answers; nothing leaves the test).
 */
const seedStripeCustomer = async () => {
  await getTestPool().query(
    `UPDATE "organization" SET "stripeId" = $1 WHERE id = $2`,
    ["cus_authz", WORLD.org],
  );
  Object.assign(stripeFake.responses, {
    "prices.list": { data: [{ id: "price_authz" }] },
    "subscriptions.list": { data: [{ id: "sub_authz" }] },
    "billingPortal.sessions.create": {
      url: "https://billing.stripe.test/session",
    },
    "checkout.sessions.create": {
      id: "cs_authz",
      url: "https://checkout.stripe.test/session",
    },
    "invoices.list": {
      data: [
        {
          id: "in_authz",
          amount_paid: 100,
          created: 1735689600,
          invoice_pdf: null,
        },
      ],
    },
    "paymentMethods.list": {
      data: [
        {
          id: "pm_authz",
          type: "card",
          card: { brand: "visa", last4: "4242" },
          billing_details: { email: "billing@authz.example.test" },
        },
      ],
    },
  });
};

const webhookInput = () => ({ webhookId: WORLD.webhook });

export const rows: Rows = {
  // P1
  "public.namespaces.list": { scope: "organization", minRole: "member" },
  // P2: a BYO store both regions accept; EU stores it, so its key must come
  // back masked (S-4)
  "public.namespaces.create": {
    scope: "organization",
    minRole: "admin",
    input: () => ({
      name: "Authz created",
      slug: "authz-created",
      vectorStoreConfig: {
        provider: "TURBOPUFFER",
        apiKey: VECTOR_STORE_KEY,
        region: "aws-eu-central-1",
      },
    }),
  },
  // P3
  "public.namespaces.get": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // P4
  "public.namespaces.update": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), name: "Authz renamed" }),
  },
  // P5 (hidden PUT alias, B-9)
  "public.namespaces.updatePut": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), name: "Authz renamed" }),
  },
  // P6
  "public.namespaces.delete": {
    scope: "namespace",
    minRole: "admin",
    input: namespaceInput,
  },
  // P7
  "public.namespaces.warmUp": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // P8
  "public.search.execute": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({
      ...namespaceInput(ids),
      query: "authz search",
      rerank: false,
    }),
  },
  // P9: lists the CRAWL job
  "public.ingestJobs.list": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // P10
  "public.ingestJobs.create": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({
      ...namespaceInput(ids),
      payload: { type: "TEXT", text: "Authz ingest" },
    }),
  },
  // P11
  "public.ingestJobs.get": {
    scope: "namespace",
    minRole: "member",
    input: jobInput,
  },
  // P12
  "public.ingestJobs.delete": {
    scope: "namespace",
    minRole: "member",
    input: jobInput,
  },
  // P13
  "public.ingestJobs.reIngest": {
    scope: "namespace",
    minRole: "member",
    input: jobInput,
  },
  // P14
  "public.documents.list": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
    seed: seedDocument,
  },
  // P15
  "public.documents.get": {
    scope: "namespace",
    minRole: "member",
    input: documentInput,
    seed: seedDocument,
  },
  // P16
  "public.documents.delete": {
    scope: "namespace",
    minRole: "member",
    input: documentInput,
    seed: seedDocument,
  },
  // P17
  "public.documents.getChunksDownloadUrl": {
    scope: "namespace",
    minRole: "member",
    input: documentInput,
    seed: seedDocument,
  },
  // P18
  "public.documents.getFileDownloadUrl": {
    scope: "namespace",
    minRole: "member",
    input: documentInput,
    seed: seedDocument,
  },
  // P19
  "public.uploads.create": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({ ...namespaceInput(ids), ...UPLOAD }),
  },
  // P20
  "public.uploads.createBatch": {
    scope: "namespace",
    minRole: "member",
    input: (ids) => ({ ...namespaceInput(ids), files: [UPLOAD] }),
  },
  // P21
  "public.hosting.get": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
    seed: seedHosting,
  },
  // P22
  "public.hosting.enable": {
    scope: "namespace",
    minRole: "admin",
    input: namespaceInput,
  },
  // P23
  "public.hosting.update": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), title: "Authz retitled" }),
    seed: seedHosting,
  },
  // P24 (hidden PUT alias, B-9)
  "public.hosting.updatePut": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), title: "Authz retitled" }),
    seed: seedHosting,
  },
  // P25
  "public.hosting.delete": {
    scope: "namespace",
    minRole: "admin",
    input: namespaceInput,
    seed: seedHosting,
  },
  // I1: the user's own organizations; any signed-in user
  "internal.organizations.list": { scope: "user", minRole: "member" },
  // I2
  "internal.organizations.getBySlug": {
    scope: "organizationSlug",
    minRole: "member",
    input: orgSlugInput,
  },
  // I3
  "internal.organizations.members": {
    scope: "organization",
    minRole: "member",
  },
  // I4
  "internal.organizations.delete": {
    scope: "organization",
    minRole: "admin",
  },
  // I5: masked configs (S-4)
  "internal.namespaces.listForOrg": {
    scope: "organization",
    minRole: "member",
  },
  // I6: masked configs (S-4)
  "internal.namespaces.getBySlug": {
    scope: "organizationSlug",
    minRole: "member",
    input: (ids) => ({ ...orgSlugInput(ids), slug: WORLD.namespace }),
  },
  // I7
  "internal.namespaces.onboardingStatus": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
  },
  // I8 (members only)
  "internal.namespaces.checkSlug": {
    scope: "organization",
    minRole: "member",
    input: () => ({ slug: WORLD.namespace }),
  },
  // I9: no demo templates on EU
  "internal.namespaces.createDemo": {
    scope: "organization",
    minRole: "admin",
    input: () => ({ templateId: "academic-research" }),
    unavailableIn: {
      eu: {
        code: "bad_request",
        status: 400,
        message: "Sample namespaces aren't available in this region",
      },
    },
  },
  // I10: never the key itself
  "internal.apiKeys.list": {
    scope: "organization",
    minRole: "admin",
    seed: seedDefaultApiKey,
  },
  // I11: the raw default key for admins, null for members
  "internal.apiKeys.getDefault": {
    scope: "organization",
    minRole: "member",
    seed: seedDefaultApiKey,
    revealsToAdmins: ["apiKey"],
  },
  // I12
  "internal.apiKeys.create": {
    scope: "organization",
    minRole: "admin",
    input: () => ({ label: "Authz key", scope: "all" }),
  },
  // I13
  "internal.apiKeys.delete": {
    scope: "organization",
    minRole: "admin",
    input: () => ({ id: DELETED_API_KEY }),
    seed: seedDeletableApiKey,
  },
  // I20
  "internal.domains.add": {
    scope: "namespace",
    minRole: "admin",
    input: (ids) => ({ ...namespaceInput(ids), domain: DOMAIN }),
    seed: seedHosting,
  },
  // I21: verifies and records the domain's status on the way
  "internal.domains.checkStatus": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
    seed: seedDomain,
  },
  // I22
  "internal.domains.get": {
    scope: "namespace",
    minRole: "member",
    input: namespaceInput,
    seed: seedDomain,
  },
  // I23
  "internal.domains.remove": {
    scope: "namespace",
    minRole: "admin",
    input: namespaceInput,
    seed: seedDomain,
  },
  // I14
  "internal.billing.upgrade": {
    scope: "organization",
    minRole: "admin",
    input: () => ({
      plan: "pro",
      period: "monthly",
      baseUrl: "http://localhost:3000/authzorg/billing/upgrade",
    }),
    seed: seedStripeCustomer,
  },
  // I15
  "internal.billing.invoices": {
    scope: "organization",
    minRole: "member",
    seed: seedStripeCustomer,
  },
  // I16
  "internal.billing.manage": {
    scope: "organization",
    minRole: "admin",
    seed: seedStripeCustomer,
  },
  // I17
  "internal.billing.paymentMethods": {
    scope: "organization",
    minRole: "member",
    seed: seedStripeCustomer,
  },
  // I18
  "internal.billing.addPaymentMethod": {
    scope: "organization",
    minRole: "admin",
    input: () => ({ method: "card" }),
    seed: seedStripeCustomer,
  },
  // I19
  "internal.billing.cancel": {
    scope: "organization",
    minRole: "admin",
    seed: seedStripeCustomer,
  },
  // I24: never a secret (RT-S3)
  "internal.webhooks.list": { scope: "organization", minRole: "member" },
  // I25: the secret for admins, null for members (RT-S3)
  "internal.webhooks.get": {
    scope: "organization",
    minRole: "member",
    input: webhookInput,
    revealsToAdmins: ["webhookSecret"],
  },
  // I26: [] where delivery logs are off (EU)
  "internal.webhooks.events": {
    scope: "organization",
    minRole: "member",
    input: webhookInput,
  },
  // I27: returns the new webhook's own secret, never the world's
  "internal.webhooks.create": {
    scope: "organization",
    minRole: "admin",
    input: ({ namespaceId }) => ({
      name: "Authz created hook",
      url: "https://hooks.example.test/authz-created",
      triggers: ["document.ready"],
      namespaceIds: [namespaceId],
    }),
  },
  // I28
  "internal.webhooks.update": {
    scope: "organization",
    minRole: "admin",
    input: () => ({ ...webhookInput(), name: "Authz renamed hook" }),
    revealsToAdmins: ["webhookSecret"],
  },
  // I29
  "internal.webhooks.delete": {
    scope: "organization",
    minRole: "admin",
    input: webhookInput,
  },
  // I30
  "internal.webhooks.toggle": {
    scope: "organization",
    minRole: "admin",
    input: webhookInput,
  },
  // I31
  "internal.webhooks.sendTest": {
    scope: "organization",
    minRole: "admin",
    input: () => ({ ...webhookInput(), trigger: "document.ready" }),
  },
  // I32: a new secret, never the world's
  "internal.webhooks.regenerateSecret": {
    scope: "organization",
    minRole: "admin",
    input: webhookInput,
  },
};
