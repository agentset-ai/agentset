/**
 * L2-13's dashboard calls over the RPC mount on the G-authz world (real
 * Postgres and Redis, Vercel faked): the session paths of ingest jobs,
 * documents, uploads and hosting (RT-C6–C8, C12–C14) and the custom domain
 * procedures (I20–I23, K10). Who may call what is G-authz's; this is what
 * each returns and changes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { FetchHandler } from "@agentset/test-utils/fakes";
import { getTestPool } from "@agentset/test-utils";
import {
  fetchFake,
  json,
  vercelApiFake,
  vercelApiHandler,
  vercelFunctionsFake,
} from "@agentset/test-utils/fakes";
import { redisCommand } from "@agentset/test-utils/redis";

import type { Outcome } from "../authz/matrix";
import type { Seeder, UserAlias } from "../authz/world";
import { loadAuthz, mountRouter } from "../authz/harness";
import { SESSION_COOKIE } from "../authz/matrix";
import { seedWorld, WORLD } from "../authz/world";

const NAMESPACE = `ns_${WORLD.namespace}`;
const DOMAIN = "docs.authz.example.test";
const HOSTING = "authzhosting";
const TOMBSTONE = "agentset:cache:tombstone";

const headersFor = (user: UserAlias) => ({
  "x-organization-id": `org_${WORLD.org}`,
  cookie: `${SESSION_COOKIE}=${user}`,
});

const okOutput = <T = unknown>(outcome: Outcome) => {
  if (!outcome.ok) {
    throw new Error(`${outcome.status} ${outcome.code} "${outcome.message}"`);
  }
  return outcome.output as T;
};

const sql = async <T extends object>(text: string, values: unknown[] = []) =>
  (await getTestPool().query<T>(text, values)).rows;

const freePlan = (overrides = "") =>
  sql(`UPDATE organization SET plan = 'free'${overrides} WHERE id = $1`, [
    WORLD.org,
  ]);

const domainRows = () =>
  sql<{ slug: string; verified: boolean; lastChecked: Date }>(
    `SELECT slug, verified, "lastChecked" FROM "Domain" ORDER BY slug`,
  );

/**
 * Vercel as one project sees it when `elsewhere` is on another project:
 * adding it answers "in use", and this project doesn't have it.
 */
const vercelWithDomainElsewhere = (elsewhere: string): FetchHandler => ({
  host: "api.vercel.com",
  handle: async (request) => {
    const { pathname } = new URL(request.url);
    if (request.method === "POST" && pathname.endsWith("/domains")) {
      const { name } = (await request.clone().json()) as { name: string };
      if (name === elsewhere) {
        return json(
          { error: { code: "domain_already_in_use", message: "In use" } },
          409,
        );
      }
    }
    if (request.method === "GET" && pathname.endsWith(`/domains/${elsewhere}`))
      return json({ error: { code: "not_found", message: "Not found" } }, 404);
    return vercelApiHandler.handle(request);
  },
});

for (const region of ["us", "eu"] as const) {
  describe(`dashboard content procedures (${region})`, () => {
    let app: Awaited<ReturnType<typeof loadAuthz>>;
    let mounted: ReturnType<typeof mountRouter>;
    let seed: Seeder;

    const call = (path: string, user: UserAlias, input?: unknown) =>
      mounted.call(path, input, headersFor(user));

    const seedHosting = () =>
      seed.hosting({ id: HOSTING, namespaceId: WORLD.namespace });

    /** The hosting with DOMAIN, on the Vercel project unless `vercel` is null. */
    const seedDomain = async (
      vercel: { verified: boolean } | null = { verified: true },
    ) => {
      await seedHosting();
      await seed.domain({ hostingId: HOSTING, slug: DOMAIN });
      if (vercel) vercelApiFake.domains.set(DOMAIN, vercel);
    };

    beforeAll(async () => {
      app = await loadAuthz(region);
      mounted = mountRouter(app.modules, app.modules.router);
    });
    afterAll(() => app.dispose());
    beforeEach(async () => {
      fetchFake.register(vercelApiHandler);
      seed = await seedWorld(region);
    });

    describe("ingest jobs, documents and uploads", () => {
      it("lists jobs as `data` with prefixed ids, by either namespace id (RT-C6)", async () => {
        for (const namespaceId of [NAMESPACE, WORLD.namespace]) {
          const { data } = okOutput<{ data: { id: string }[] }>(
            await call("public.ingestJobs.list", "member", { namespaceId }),
          );
          expect(data.map((job) => job.id)).toEqual([`job_${WORLD.crawlJob}`]);
        }
      });

      it("answers 429 to a session over the free pages limit (RT-C7)", async () => {
        await freePlan(`, "totalPages" = 10, "pagesLimit" = 10`);

        expect(
          await call("public.ingestJobs.create", "admin", {
            namespaceId: NAMESPACE,
            payload: { type: "TEXT", text: "Over the limit" },
          }),
        ).toEqual({
          ok: false,
          status: 429,
          code: "rate_limit_exceeded",
          message:
            "You've reached your  limit of 10 pages on the Free plan. Please upgrade to add more pages.",
        });
      });

      it("refuses accurate mode to a free organization's session (RT-C8)", async () => {
        await freePlan();

        expect(
          await call("public.ingestJobs.create", "owner", {
            namespaceId: NAMESPACE,
            payload: { type: "TEXT", text: "Accurate" },
            config: { mode: "accurate" },
          }),
        ).toEqual({
          ok: false,
          status: 400,
          code: "bad_request",
          message: "Accurate mode requires a pro subscription.",
        });
        expect(
          await sql(`SELECT id FROM ingest_job WHERE id <> $1`, [
            WORLD.crawlJob,
          ]),
        ).toEqual([]);
      });

      it("returns a document's stored properties (RT-C12)", async () => {
        const properties = { fileSize: 2048, mimeType: "application/pdf" };
        await seed.document({
          id: "authzdoc",
          namespaceId: WORLD.namespace,
          ingestJobId: WORLD.crawlJob,
          name: "authz.pdf",
          source: { type: "TEXT", text: "Properties" },
          documentProperties: properties,
        });

        const { data } = okOutput<{
          data: { id: string; properties: unknown }[];
        }>(
          await call("public.documents.list", "member", {
            namespaceId: NAMESPACE,
            ingestJobId: `job_${WORLD.crawlJob}`,
          }),
        );
        expect(data).toEqual([
          expect.objectContaining({ id: "doc_authzdoc", properties }),
        ]);
      });

      it("answers 429 to an upload over the plan's size (RT-C13)", async () => {
        await freePlan();

        expect(
          await call("public.uploads.createBatch", "member", {
            namespaceId: NAMESPACE,
            files: [
              {
                fileName: "big.pdf",
                contentType: "application/pdf",
                fileSize: 6 * 1024 * 1024,
              },
            ],
          }),
        ).toMatchObject({
          ok: false,
          status: 429,
          code: "rate_limit_exceeded",
          message: expect.stringContaining('"big.pdf" exceeds'),
        });
      });

      it("answers 404 to a session without hosting (RT-C14)", async () => {
        expect(
          await call("public.hosting.get", "member", {
            namespaceId: NAMESPACE,
          }),
        ).toEqual({
          ok: false,
          status: 404,
          code: "not_found",
          message: "Hosting not found for this namespace.",
        });
      });
    });

    describe("domains", () => {
      it("adds a domain to the hosting and the Vercel project (I20)", async () => {
        await seedHosting();

        expect(
          okOutput(
            await call("internal.domains.add", "admin", {
              namespaceId: NAMESPACE,
              domain: DOMAIN,
            }),
          ),
        ).toEqual({ slug: DOMAIN, verified: false });
        expect(await domainRows()).toEqual([
          expect.objectContaining({ slug: DOMAIN, verified: false }),
        ]);
        expect(vercelApiFake.requests).toEqual([
          expect.objectContaining({
            method: "POST",
            body: { name: DOMAIN },
          }),
        ]);
        // K10: the hosting's routes are expired
        expect(vercelFunctionsFake.expiredTags).toEqual([`hosting:${HOSTING}`]);
        expect(await redisCommand(["GET", `hosting:domain:${DOMAIN}`])).toBe(
          TOMBSTONE,
        );
      });

      it("stores domain names trimmed and in lowercase", async () => {
        await seedHosting();

        expect(
          okOutput(
            await call("internal.domains.add", "admin", {
              namespaceId: NAMESPACE,
              domain: ` ${DOMAIN.toUpperCase()} `,
            }),
          ),
        ).toEqual({ slug: DOMAIN, verified: false });
        expect(await domainRows()).toEqual([
          expect.objectContaining({ slug: DOMAIN }),
        ]);
        expect(vercelApiFake.requests).toEqual([
          expect.objectContaining({ method: "POST", body: { name: DOMAIN } }),
        ]);
      });

      it.each([
        ["added in another case", DOMAIN, DOMAIN.toUpperCase()],
        ["stored in another case", "Docs.Authz.Example.Test", DOMAIN],
      ])("finds a domain in any case: %s", async (_label, stored, domain) => {
        await seedHosting();
        const other = await seed.hosting({
          namespaceId: WORLD.otherNamespace,
        });
        await seed.domain({ hostingId: other.id, slug: stored });
        const before = await domainRows();

        expect(
          await call("internal.domains.add", "admin", {
            namespaceId: NAMESPACE,
            domain,
          }),
        ).toEqual({
          ok: false,
          status: 400,
          code: "bad_request",
          message: "Domain is already in use.",
        });
        expect(await domainRows()).toEqual(before);
        expect(vercelApiFake.requests).toEqual([]);
      });

      it.each([
        ["without hosting", 404, "not_found", "Hosting not found"],
        ["with a domain set", 409, "conflict", "You already set a domain"],
        ["for an invalid domain", 400, "bad_request", "Invalid domain"],
        [
          "for another hosting's domain",
          400,
          "bad_request",
          "Domain is already in use.",
        ],
      ])("refuses a domain %s", async (label, status, code, message) => {
        let domain = DOMAIN;
        if (label === "with a domain set") await seedDomain();
        if (label === "for an invalid domain") {
          await seedHosting();
          domain = "not a domain";
        }
        if (label === "for another hosting's domain") {
          await seedHosting();
          const otherNamespace = await seed.namespace({
            organizationId: WORLD.org,
          });
          const other = await seed.hosting({ namespaceId: otherNamespace.id });
          await seed.domain({ hostingId: other.id, slug: DOMAIN });
        }
        const before = await domainRows();

        expect(
          await call("internal.domains.add", "owner", {
            namespaceId: NAMESPACE,
            domain,
          }),
        ).toEqual({ ok: false, status, code, message });
        expect(await domainRows()).toEqual(before);
      });

      it("passes a Vercel refusal on as 422", async () => {
        await seedHosting();
        fetchFake.register({
          host: "api.vercel.com",
          handle: () =>
            json({ error: { code: "forbidden", message: "Not allowed" } }, 403),
        });

        expect(
          await call("internal.domains.add", "admin", {
            namespaceId: NAMESPACE,
            domain: DOMAIN,
          }),
        ).toEqual({
          ok: false,
          status: 422,
          code: "unprocessable_entity",
          message: "Not allowed",
        });
        expect(await domainRows()).toEqual([]);
      });

      it("accepts a domain already on this project", async () => {
        await seedHosting();
        vercelApiFake.domains.set(DOMAIN, { verified: true });

        expect(
          okOutput(
            await call("internal.domains.add", "admin", {
              namespaceId: NAMESPACE,
              domain: DOMAIN,
            }),
          ),
        ).toEqual({ slug: DOMAIN, verified: false });
      });

      if (region === "eu") {
        it("refuses a domain in use on another project", async () => {
          await seedHosting();
          fetchFake.register(vercelWithDomainElsewhere(DOMAIN));

          expect(
            await call("internal.domains.add", "admin", {
              namespaceId: NAMESPACE,
              domain: DOMAIN,
            }),
          ).toEqual({
            ok: false,
            status: 409,
            code: "conflict",
            message: "Domain is already in use.",
          });
          expect(await domainRows()).toEqual([]);
        });

        it("refuses agentset.ai domains before calling Vercel", async () => {
          await seedHosting();

          expect(
            await call("internal.domains.add", "admin", {
              namespaceId: NAMESPACE,
              domain: "docs.agentset.ai",
            }),
          ).toEqual({
            ok: false,
            status: 400,
            code: "bad_request",
            message: "agentset.ai domains can't be used as custom domains.",
          });
          expect(vercelApiFake.requests).toEqual([]);
        });
      } else {
        it("accepts a domain in use on another project", async () => {
          await seedHosting();
          fetchFake.register(vercelWithDomainElsewhere(DOMAIN));

          expect(
            okOutput(
              await call("internal.domains.add", "admin", {
                namespaceId: NAMESPACE,
                domain: DOMAIN,
              }),
            ),
          ).toEqual({ slug: DOMAIN, verified: false });
        });
      }

      it("returns the hosting's domain or null, by either namespace id (I22)", async () => {
        const get = (namespaceId = NAMESPACE) =>
          call("internal.domains.get", "member", { namespaceId });

        expect(okOutput(await get())).toBeNull();
        await seedHosting();
        expect(okOutput(await get())).toBeNull();
        await seed.domain({
          hostingId: HOSTING,
          slug: DOMAIN,
          verified: true,
          lastChecked: new Date("2026-01-02T03:04:05Z"),
        });
        for (const namespaceId of [NAMESPACE, WORLD.namespace]) {
          expect(okOutput(await get(namespaceId))).toEqual({
            slug: DOMAIN,
            verified: true,
            lastChecked: new Date("2026-01-02T03:04:05Z"),
          });
        }
      });

      describe("status (I21)", () => {
        const checkStatus = async () =>
          okOutput<{ status: string; response: Record<string, unknown> }>(
            await call("internal.domains.checkStatus", "member", {
              namespaceId: NAMESPACE,
            }),
          );

        it("records a configured domain as verified", async () => {
          await seedDomain();

          const { status, response } = await checkStatus();
          expect(status).toBe("Valid Configuration");
          expect(response).toMatchObject({
            configJson: { misconfigured: false },
            domainJson: { name: DOMAIN, verified: true },
            prismaResponse: { slug: DOMAIN, verified: true },
          });
          const { lastChecked } = response.prismaResponse as {
            lastChecked: Date;
          };
          expect(lastChecked.getTime()).toBeGreaterThan(Date.now() - 60_000);
          expect(await domainRows()).toEqual([
            expect.objectContaining({ verified: true }),
          ]);
        });

        it("records a misconfigured domain as unverified", async () => {
          await seedDomain();
          await sql(`UPDATE "Domain" SET verified = true`);
          vercelApiFake.misconfigured.add(DOMAIN);

          expect((await checkStatus()).status).toBe("Invalid Configuration");
          expect(await domainRows()).toEqual([
            expect.objectContaining({ verified: false }),
          ]);
        });

        it("verifies a pending domain on the way", async () => {
          await seedDomain({ verified: false });

          const { status, response } = await checkStatus();
          expect(status).toBe("Valid Configuration");
          expect(response).toMatchObject({
            verificationJson: { name: DOMAIN, verified: true },
          });
          expect(vercelApiFake.domains.get(DOMAIN)).toEqual({
            verified: true,
          });
        });

        it("reports a domain missing on Vercel", async () => {
          await seedDomain(null);

          expect((await checkStatus()).status).toBe("Domain Not Found");
        });

        it("answers 404 without a domain", async () => {
          await seedHosting();

          expect(
            await call("internal.domains.checkStatus", "member", {
              namespaceId: NAMESPACE,
            }),
          ).toEqual({
            ok: false,
            status: 404,
            code: "not_found",
            message: "Domain not found",
          });
        });
      });

      it("removes the domain from the hosting and the Vercel project (I23)", async () => {
        await seedDomain();
        const remove = () =>
          call("internal.domains.remove", "admin", { namespaceId: NAMESPACE });

        expect(okOutput(await remove())).toEqual({ success: true });
        expect(await domainRows()).toEqual([]);
        expect(vercelApiFake.domains.has(DOMAIN)).toBe(false);
        // K10: a removed domain stops serving on the next request
        expect(vercelFunctionsFake.expiredTags).toEqual([`hosting:${HOSTING}`]);
        expect(await redisCommand(["GET", `hosting:domain:${DOMAIN}`])).toBe(
          TOMBSTONE,
        );

        expect(await remove()).toEqual({
          ok: false,
          status: 404,
          code: "not_found",
          message: "Domain not found",
        });
      });

      it("keeps the Vercel project's domain while another row has the name in any case", async () => {
        await seedHosting();
        await seed.domain({ hostingId: HOSTING, slug: DOMAIN.toUpperCase() });
        const other = await seed.hosting({
          namespaceId: WORLD.otherNamespace,
        });
        await seed.domain({ hostingId: other.id, slug: DOMAIN });
        vercelApiFake.domains.set(DOMAIN, { verified: true });

        expect(
          okOutput(
            await call("internal.domains.remove", "admin", {
              namespaceId: NAMESPACE,
            }),
          ),
        ).toEqual({ success: true });
        expect(await domainRows()).toEqual([
          expect.objectContaining({ slug: DOMAIN }),
        ]);
        expect(vercelApiFake.domains.has(DOMAIN)).toBe(true);
        expect(vercelApiFake.requests).toEqual([]);
      });
    });
  });
}
