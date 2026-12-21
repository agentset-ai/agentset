/**
 * meter-org-documents-job on the harness (L4-06): every billable document of
 * the organization (all its namespaces, not DELETING or FAILED, pages > 0)
 * is metered to Stripe exactly once, in batches of at most 100, newest
 * first per namespace. The keyset pages over (createdAt, id) with ties on
 * createdAt and ids that don't follow creation order (port checklist:
 * non-monotonic ids; R2: the cursor's Date equality). Other organizations'
 * documents are never read.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { stripeFake } from "@agentset/test-utils/fakes";
import { truncateAll } from "@agentset/test-utils/pg";
import { seedDate } from "@agentset/test-utils/seed";

import type { Jobs } from "./harness";
import type { Seeder } from "./world";
import { loadJobs, resetRuntime, runTask, sql } from "./harness";
import {
  documentRow,
  ingestJobRow,
  NS,
  NS2,
  ORG,
  OTHER_NS,
  OTHER_ORG,
  seedWorld,
  STRIPE_CUSTOMER,
} from "./world";

const SESSION = "v2.billing.meterEventSession.create";
const STREAM = "v2.billing.meterEventStream.create";
const TOKEN = "mes_token_test";

interface MeterEvent {
  identifier: string;
  payload: { stripe_customer_id: string; value: string };
}

/** The meter event batches sent to Stripe, in order. */
const batches = () =>
  stripeFake.calls
    .filter((call) => call.method === STREAM)
    .map((call) => {
      const [body, options] = call.args as [
        { events: MeterEvent[] },
        { apiKey: string },
      ];
      expect(options).toEqual({ apiKey: TOKEN });
      return body.events;
    });

/** Document ids of the metered events, in order. */
const meteredIds = () =>
  batches()
    .flat()
    .map((event) => event.identifier.replace(/^doc_/, ""));

/** Seeded billable documents of a namespace, newest first. */
interface Billable {
  id: string;
  createdAt: Date;
  totalPages: number;
}

const newestFirst = (documents: Billable[]) =>
  [...documents]
    .sort(
      (a, b) =>
        b.createdAt.getTime() - a.createdAt.getTime() ||
        (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    )
    .map(({ id }) => id);

/**
 * `count` billable documents in one INSERT: createdAt shared by groups of
 * 7, ids that run against creation order, pages 1..9 (some fractional).
 */
const seedBillable = async (
  namespaceId: string,
  ingestJobId: string,
  prefix: string,
  count: number,
): Promise<Billable[]> => {
  const documents = Array.from({ length: count }, (_, i) => ({
    // unique, in no relation to creation order
    id: `${prefix}${String(((count - i) * 7919) % 100_003).padStart(6, "0")}`,
    createdAt: seedDate(Math.floor(i / 7)),
    totalPages: (i % 9) + 1 + (i % 4 === 0 ? 0.5 : 0),
  }));
  await sql(
    `INSERT INTO document (id, "namespaceId", "ingestJobId", status, source,
                           "totalPages", "createdAt", "updatedAt")
     SELECT d.id, $1, $2, 'COMPLETED', '{"type":"TEXT","text":"t"}'::jsonb,
            d.pages, d.created, d.created
       FROM unnest($3::text[], $4::float8[], $5::timestamp[])
            AS d(id, pages, created)`,
    [
      namespaceId,
      ingestJobId,
      documents.map(({ id }) => id),
      documents.map(({ totalPages }) => totalPages),
      documents.map(({ createdAt }) =>
        createdAt.toISOString().replace("T", " ").replace("Z", ""),
      ),
    ],
  );
  return documents;
};

for (const region of ["us", "eu"] as const) {
  describe(`meter-org-documents (${region})`, () => {
    let jobs: Jobs;
    let seed: Seeder;

    beforeAll(async () => {
      jobs = await loadJobs(region);
    });
    afterAll(() => jobs.dispose());

    beforeEach(async () => {
      await truncateAll();
      await resetRuntime();
      seed = await seedWorld();
      stripeFake.responses[SESSION] = { authentication_token: TOKEN };
      for (const [id, namespaceId] of [
        ["job1", NS],
        ["job2", NS2],
        ["jobother", OTHER_NS],
      ] as const) {
        await ingestJobRow(seed, { id, namespaceId });
      }
    });

    it("meters every billable document once, newest first, 100 per batch", async () => {
      const ns = await seedBillable(NS, "job1", "a", 233);
      const ns2 = await seedBillable(NS2, "job2", "b", 5);
      // QUEUED is billable (only DELETING and FAILED are not), the newest
      const queued = { id: "queued", createdAt: seedDate(1000), totalPages: 2 };
      await documentRow(seed, {
        ...queued,
        ingestJobId: "job1",
        status: "QUEUED",
        completedAt: null,
      });
      // not billable: being deleted, failed, no pages
      for (const [id, status, totalPages] of [
        ["deleting", "DELETING", 3],
        ["failed", "FAILED", 3],
        ["nopages", "COMPLETED", 0],
      ] as const) {
        await documentRow(seed, {
          id,
          ingestJobId: "job1",
          status,
          totalPages,
        });
      }
      // another organization's documents
      await seedBillable(OTHER_NS, "jobother", "z", 3);

      const run = await runTask(jobs.tasks.meterOrgDocuments, {
        organizationId: ORG,
      });

      expect(run.error).toBeUndefined();
      const billable = [...ns, queued, ...ns2];
      expect(run.output).toEqual({
        organizationId: ORG,
        metered: true,
        stripeCustomerId: STRIPE_CUSTOMER,
        documentsProcessed: billable.length,
        pagesProcessed: billable.reduce((sum, doc) => sum + doc.totalPages, 0),
      });

      expect(
        stripeFake.calls.filter((call) => call.method === SESSION),
      ).toHaveLength(1);
      const sizes = batches().map((events) => events.length);
      expect(sizes.every((size) => size <= 100)).toBe(true);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(billable.length);

      const ids = meteredIds();
      expect(new Set(ids).size).toBe(ids.length);
      // per namespace newest first (namespaces in any order)
      expect(ids.filter((id) => !id.startsWith("b"))).toEqual(
        newestFirst([...ns, queued]),
      );
      expect(ids.filter((id) => id.startsWith("b"))).toEqual(newestFirst(ns2));

      const events = batches().flat();
      expect(
        events.every(
          (event) => event.payload.stripe_customer_id === STRIPE_CUSTOMER,
        ),
      ).toBe(true);
      expect(
        events.find((event) => event.identifier === `doc_${ns[0]!.id}`)?.payload
          .value,
      ).toBe(ns[0]!.totalPages.toFixed(2));
    });

    it("pages through a namespace whose documents all share one createdAt", async () => {
      const ids = Array.from(
        { length: 250 },
        (_, i) => `same${String((i * 37) % 250).padStart(3, "0")}`,
      );
      await sql(
        `INSERT INTO document (id, "namespaceId", "ingestJobId", status, source,
                               "totalPages", "createdAt", "updatedAt")
         SELECT id, $1, 'job1', 'COMPLETED', '{"type":"TEXT","text":"t"}'::jsonb,
                1, '2025-03-30 23:30:00.123', '2025-03-30 23:30:00.123'
           FROM unnest($2::text[]) AS id`,
        [NS, ids],
      );

      const run = await runTask(jobs.tasks.meterOrgDocuments, {
        organizationId: ORG,
      });

      expect(run.error).toBeUndefined();
      expect(run.output).toMatchObject({
        documentsProcessed: 250,
        pagesProcessed: 250,
      });
      expect(batches().map((events) => events.length)).toEqual([100, 100, 50]);
      expect(meteredIds()).toEqual([...ids].sort().reverse());
    });

    it("meters nothing for a free plan or an organization without a Stripe customer", async () => {
      await seedBillable(NS, "job1", "a", 3);
      await seedBillable(OTHER_NS, "jobother", "z", 3);
      await sql(`UPDATE organization SET plan = 'free' WHERE id = $1`, [ORG]);

      for (const organizationId of [ORG, OTHER_ORG]) {
        const run = await runTask(jobs.tasks.meterOrgDocuments, {
          organizationId,
        });

        expect(run.error).toBeUndefined();
        expect(run.output).toEqual({
          organizationId,
          metered: false,
          reason: "Not a pro plan or no Stripe customer ID",
        });
      }
      expect(stripeFake.calls).toEqual([]);
    });

    it("reports an organization without billable documents", async () => {
      await documentRow(seed, {
        id: "nopages",
        ingestJobId: "job1",
        totalPages: 0,
      });

      const run = await runTask(jobs.tasks.meterOrgDocuments, {
        organizationId: ORG,
      });

      expect(run.error).toBeUndefined();
      expect(run.output).toEqual({
        organizationId: ORG,
        metered: false,
        reason: "No documents to meter",
        documentsProcessed: 0,
      });
      // the session is opened before the documents are read
      expect(stripeFake.calls.map((call) => call.method)).toEqual([SESSION]);
    });

    it("fails for a missing organization", async () => {
      const run = await runTask(jobs.tasks.meterOrgDocuments, {
        organizationId: "missing",
      });

      expect(run.ok).toBe(false);
      expect((run.error as Error).message).toBe("Organization not found");
      expect(stripeFake.calls).toEqual([]);
    });
  });
}
