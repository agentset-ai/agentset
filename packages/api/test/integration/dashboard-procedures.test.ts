/**
 * L2-12's dashboard procedures over the RPC mount on the G-authz world
 * (real Postgres and Redis): organizations (I1–I4), namespaces (I5–I9 and
 * the session path of P2, RT-C2), API keys (I10–I13, with the LS-1
 * regression) and the playground's search quota (RT-C5). Who may call
 * what is G-authz's; this is what each returns and changes.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { getTestPool } from "@agentset/test-utils";
import { triggerRecorder } from "@agentset/test-utils/fakes";

import type { Outcome } from "../authz/matrix";
import type { Seeder, UserAlias } from "../authz/world";
import { loadAuthz, mountRouter } from "../authz/harness";
import { SESSION_COOKIE } from "../authz/matrix";
import {
  DEFAULT_API_KEY,
  seedWorld,
  USERS,
  VECTOR_STORE_KEY,
  WORLD,
} from "../authz/world";

const OWN_ORG = `org_${WORLD.org}`;

const headersFor = (user: UserAlias, organizationId = OWN_ORG) => ({
  "x-organization-id": organizationId,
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

const totalNamespaces = async () =>
  (
    await sql<{ totalNamespaces: number }>(
      `SELECT "totalNamespaces" FROM organization WHERE id = $1`,
      [WORLD.org],
    )
  )[0]?.totalNamespaces;

for (const region of ["us", "eu"] as const) {
  describe(`dashboard procedures (${region})`, () => {
    let app: Awaited<ReturnType<typeof loadAuthz>>;
    let mounted: ReturnType<typeof mountRouter>;
    let seed: Seeder;

    /** A key this region's API takes (EU keys carry their own prefix). */
    const regionKey = (name: string) =>
      `${region === "eu" ? "agentset_eu_" : "agentset_"}${name}0007`;

    const seedKey = (id: string, organizationId: string = WORLD.org) =>
      seed.organizationApiKey({ id, organizationId, key: regionKey(id) });

    const call = (
      path: string,
      user: UserAlias,
      input?: unknown,
      organizationId?: string,
    ) => mounted.call(path, input, headersFor(user, organizationId));

    /** A REST request with an API key, as the SDKs send it. */
    const restStatus = async (apiKey: string) =>
      (
        await mounted.handleRest(
          new Request("http://localhost:3000/api/v1/namespace", {
            headers: { authorization: `Bearer ${apiKey}` },
          }),
        )
      ).status;

    beforeAll(async () => {
      app = await loadAuthz(region);
      mounted = mountRouter(app.modules, app.modules.router);
    });
    afterAll(() => app.dispose());
    beforeEach(async () => {
      seed = await seedWorld(region);
    });

    describe("organizations", () => {
      it("lists the user's ACTIVE organizations with their ACTIVE namespaces (I1)", async () => {
        await seed.organization({
          id: "authzgone",
          slug: "authzgone",
          status: "DELETING",
        });
        await seed.member({
          organizationId: "authzgone",
          userId: USERS.owner,
          role: "owner",
        });

        const organizations = okOutput<
          { id: string; slug: string; namespaces: { id: string }[] }[]
        >(await call("internal.organizations.list", "owner"));

        expect(organizations).toEqual([
          expect.objectContaining({
            id: WORLD.org,
            slug: WORLD.org,
            namespaces: [
              expect.objectContaining({
                id: `ns_${WORLD.namespace}`,
                slug: WORLD.namespace,
              }),
            ],
          }),
        ]);
        expect(
          okOutput(await call("internal.organizations.list", "outsider")),
        ).toEqual([expect.objectContaining({ id: WORLD.otherOrg })]);
      });

      it("returns the organization of a slug with the caller's membership (I2)", async () => {
        const as = async (user: UserAlias) =>
          okOutput<{
            id: string;
            isAdmin: boolean;
            isOwner: boolean;
            currentMemberId: string;
            members: { id: string; role: string }[];
          }>(
            await call("internal.organizations.getBySlug", user, {
              orgSlug: WORLD.org,
            }),
          );
        const memberIds = Object.fromEntries(
          (
            await sql<{ userId: string; id: string }>(
              `SELECT "userId", id FROM member WHERE "organizationId" = $1`,
              [WORLD.org],
            )
          ).map(({ userId, id }) => [userId, id]),
        );

        const admin = await as("admin");
        expect(admin).toMatchObject({
          id: WORLD.org,
          isAdmin: true,
          isOwner: false,
          currentMemberId: memberIds[USERS.admin],
          members: [{ id: memberIds[USERS.admin], role: "admin" }],
        });
        expect(await as("owner")).toMatchObject({
          isAdmin: true,
          isOwner: true,
        });
        expect(await as("member")).toMatchObject({
          isAdmin: false,
          isOwner: false,
        });
        expect(
          await call("internal.organizations.getBySlug", "member", {
            orgSlug: "nope",
          }),
        ).toMatchObject({ ok: false, status: 404, code: "not_found" });
      });

      it("lists members oldest first and pending invitations only (I3)", async () => {
        for (const status of ["pending", "accepted"]) {
          await seed.invitation({
            id: `authzinvite${status}`,
            organizationId: WORLD.org,
            inviterId: USERS.owner,
            email: `${status}@authz.example.test`,
            status,
          });
        }

        const { members, invitations } = okOutput<{
          members: { userId: string; user: { email: string } }[];
          invitations: { id: string }[];
        }>(await call("internal.organizations.members", "member"));

        expect(members.map((m) => m.userId)).toEqual([
          USERS.owner,
          USERS.admin,
          USERS.member,
        ]);
        expect(members[0]?.user.email).toBe("owner@authz.example.test");
        expect(invitations.map((i) => i.id)).toEqual(["authzinvitepending"]);
      });

      it("deletes the organization once (I4)", async () => {
        expect(
          okOutput(await call("internal.organizations.delete", "admin")),
        ).toEqual({ success: true });

        expect(
          await sql(`SELECT status FROM organization WHERE id = $1`, [
            WORLD.org,
          ]),
        ).toEqual([{ status: "DELETING" }]);
        expect(triggerRecorder.runs.map((run) => run.taskId)).toEqual([
          "delete-organization-job",
        ]);
        expect(await call("internal.organizations.delete", "owner")).toEqual({
          ok: false,
          code: "bad_request",
          status: 400,
          message: "Organization is already being deleted",
        });
      });
    });

    describe("namespaces", () => {
      it("lists ACTIVE namespaces newest first, masked, with their stats (I5)", async () => {
        await seed.namespace({
          id: "authznewer",
          organizationId: WORLD.org,
          slug: "authznewer",
          createdAt: new Date(Date.UTC(2030, 0, 1)),
          totalDocuments: 3,
        });

        const namespaces = okOutput<Record<string, unknown>[]>(
          await call("internal.namespaces.listForOrg", "member"),
        );

        expect(namespaces.map((ns) => ns.id)).toEqual([
          "ns_authznewer",
          `ns_${WORLD.namespace}`,
        ]);
        expect(namespaces[0]).toMatchObject({
          organizationId: OWN_ORG,
          totalDocuments: 3,
          totalIngestJobs: 0,
          totalPages: 0,
          totalPlaygroundUsage: 0,
          demoId: null,
        });
        expect(namespaces[1]).toMatchObject({
          vectorStoreConfig: { apiKey: `••••${VECTOR_STORE_KEY.slice(-4)}` },
        });
        expect(namespaces[1]).not.toHaveProperty("status");
        expect(namespaces[1]).not.toHaveProperty("fileStoreConfig");
      });

      it("finds a namespace by slug; missing or DELETING → 404 (I6, RT-C3)", async () => {
        const bySlug = (slug: string) =>
          call("internal.namespaces.getBySlug", "member", {
            orgSlug: WORLD.org,
            slug,
          });

        expect(okOutput(await bySlug(WORLD.namespace))).toMatchObject({
          id: `ns_${WORLD.namespace}`,
          slug: WORLD.namespace,
        });
        for (const slug of [WORLD.deleting, WORLD.otherNamespace, "nope"]) {
          expect(await bySlug(slug)).toEqual({
            ok: false,
            code: "not_found",
            status: 404,
            message: "Namespace not found",
          });
        }
      });

      it("reports the quick-start steps done (I7)", async () => {
        const status = () =>
          call("internal.namespaces.onboardingStatus", "member", {
            namespaceId: `ns_${WORLD.namespace}`,
          });

        // the world's organization has an API key
        expect(okOutput(await status())).toEqual({
          ingestDocuments: false,
          playground: false,
          createApiKey: true,
        });
        await sql(
          `UPDATE namespace SET "totalIngestJobs" = 1, "totalPlaygroundUsage" = 2 WHERE id = $1`,
          [WORLD.namespace],
        );
        await sql(`DELETE FROM "OrganizationApiKey"`);
        expect(okOutput(await status())).toEqual({
          ingestDocuments: true,
          playground: true,
          createApiKey: false,
        });
      });

      it("checks slugs within the organization, any status (I8)", async () => {
        const taken = async (slug: string) =>
          okOutput(
            await call("internal.namespaces.checkSlug", "member", { slug }),
          );

        expect(await taken(WORLD.namespace)).toBe(true);
        expect(await taken(WORLD.deleting)).toBe(true);
        expect(await taken(WORLD.otherNamespace)).toBe(false);
        expect(await taken("authz-free")).toBe(false);
      });

      it("creates sample namespaces where the region offers them (I9)", async () => {
        const create = (templateId = "academic-research") =>
          call("internal.namespaces.createDemo", "admin", { templateId });

        if (region === "eu") {
          expect(await create()).toMatchObject({
            ok: false,
            status: 400,
            message: "Sample namespaces aren't available in this region",
          });
          return;
        }

        const before = await totalNamespaces();
        const first = okOutput<{ id: string; slug: string }>(await create());
        const second = okOutput<{ id: string; slug: string }>(await create());

        expect(first).toMatchObject({
          slug: "academic-research",
          demoId: "academic-research",
          vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
        });
        expect(first.id).toMatch(/^ns_/);
        expect(second.slug).toBe("academic-research-2");
        expect(await totalNamespaces()).toBe((before ?? 0) + 2);
        expect(triggerRecorder.runs.map((run) => run.taskId)).toEqual([
          "seed-demo-namespace",
          "seed-demo-namespace",
        ]);
        expect(await create("nope")).toMatchObject({
          ok: false,
          status: 400,
          message: "Invalid template ID",
        });
      });

      it("keeps a session's configs and counts the namespace (P2, RT-C2)", async () => {
        const before = await totalNamespaces();
        const input = {
          name: "Session created",
          slug: "session-created",
          vectorStoreConfig: {
            provider: "TURBOPUFFER",
            apiKey: VECTOR_STORE_KEY,
            region: "aws-eu-central-1",
          },
        };

        const created = okOutput<Record<string, unknown>>(
          await call("public.namespaces.create", "admin", input),
        );

        expect(created).toMatchObject({
          slug: "session-created",
          vectorStoreConfig: { apiKey: `••••${VECTOR_STORE_KEY.slice(-4)}` },
        });
        expect(
          await sql(
            `SELECT "vectorStoreConfig", "embeddingConfig" FROM namespace WHERE slug = $1`,
            ["session-created"],
          ),
        ).toEqual([
          {
            vectorStoreConfig: input.vectorStoreConfig,
            embeddingConfig: {
              provider: "MANAGED_OPENAI",
              model: "text-embedding-3-large",
            },
          },
        ]);
        expect(await totalNamespaces()).toBe((before ?? 0) + 1);

        // a taken slug changes nothing
        expect(
          await call("public.namespaces.create", "admin", input),
        ).toMatchObject({ ok: false, status: 409, code: "conflict" });
        expect(await totalNamespaces()).toBe((before ?? 0) + 1);
      });

      it("keeps the API key path of P2 as it was (B-6, no count)", async () => {
        await seedKey("authzrestkey");
        const before = await totalNamespaces();
        const response = await mounted.handleRest(
          new Request("http://localhost:3000/api/v1/namespace", {
            method: "POST",
            headers: {
              authorization: `Bearer ${regionKey("authzrestkey")}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              name: "Key created",
              slug: "key-created",
              vectorStoreConfig: {
                provider: "TURBOPUFFER",
                apiKey: VECTOR_STORE_KEY,
                region: "aws-eu-central-1",
              },
            }),
          }),
        );

        expect(response.status).toBe(201);
        const [row] = await sql<{ vectorStoreConfig: unknown }>(
          `SELECT "vectorStoreConfig" FROM namespace WHERE slug = $1`,
          ["key-created"],
        );
        expect(row?.vectorStoreConfig ?? null).toEqual(
          region === "us"
            ? null
            : expect.objectContaining({ apiKey: VECTOR_STORE_KEY }),
        );
        expect(await totalNamespaces()).toBe(before);
      });
    });

    describe("API keys", () => {
      it("lists the organization's keys without the key (I10)", async () => {
        await seedKey("authzotherkey", WORLD.otherOrg);

        const keys = okOutput<Record<string, unknown>[]>(
          await call("internal.apiKeys.list", "admin"),
        );

        expect(keys).toHaveLength(1);
        expect(keys[0]).toMatchObject({ organizationId: WORLD.org });
        expect(keys[0]).not.toHaveProperty("key");
      });

      it("reveals the default key to admins only (I11, S-6)", async () => {
        await seed.organizationApiKey({
          organizationId: WORLD.org,
          key: DEFAULT_API_KEY,
          label: "Default API Key",
        });

        for (const user of ["admin", "owner"] as const) {
          expect(
            okOutput(await call("internal.apiKeys.getDefault", user)),
          ).toBe(DEFAULT_API_KEY);
        }
        expect(
          okOutput(await call("internal.apiKeys.getDefault", "member")),
        ).toBeNull();
      });

      it("creates a working key, shown once (I12)", async () => {
        const created = okOutput<{ id: string; key: string; label: string }>(
          await call("internal.apiKeys.create", "admin", {
            label: "CI",
            scope: "all",
          }),
        );

        expect(created.label).toBe("CI");
        expect(created.key).toMatch(/^agentset_/);
        expect(await restStatus(created.key)).toBe(200);
        const listed = okOutput<Record<string, unknown>[]>(
          await call("internal.apiKeys.list", "admin"),
        );
        expect(listed.map((key) => key.id)).toContain(created.id);
        expect(JSON.stringify(listed)).not.toContain(created.key);
      });

      it("deletes a key of the organization; it fails auth at once (I13, K4)", async () => {
        await seedKey("authzkeygone");
        await seedKey("authzkeykept");
        expect(await restStatus(regionKey("authzkeygone"))).toBe(200);

        expect(
          okOutput(
            await call("internal.apiKeys.delete", "admin", {
              id: "authzkeygone",
            }),
          ),
        ).toEqual({ success: true });

        expect(await restStatus(regionKey("authzkeygone"))).toBe(401);
        expect(await restStatus(regionKey("authzkeykept"))).toBe(200);
      });

      it("never deletes another organization's key (LS-1)", async () => {
        await seedKey("authzotherkey", WORLD.otherOrg);
        expect(await restStatus(regionKey("authzotherkey"))).toBe(200);

        expect(
          await call("internal.apiKeys.delete", "admin", {
            id: "authzotherkey",
          }),
        ).toEqual({
          ok: false,
          code: "not_found",
          status: 404,
          message: "API key not found",
        });

        expect(
          await sql(`SELECT id FROM "OrganizationApiKey" WHERE id = $1`, [
            "authzotherkey",
          ]),
        ).toHaveLength(1);
        expect(await restStatus(regionKey("authzotherkey"))).toBe(200);
      });
    });

    describe("search", () => {
      it("holds the playground to the organization's search limit (RT-C5)", async () => {
        await sql(
          `UPDATE organization SET "searchUsage" = "searchLimit" WHERE id = $1`,
          [WORLD.org],
        );

        const outcome = await call("public.search.execute", "member", {
          namespaceId: `ns_${WORLD.namespace}`,
          query: "quota",
          rerank: false,
        });

        expect(outcome).toMatchObject({
          ok: false,
          code: "rate_limit_exceeded",
          status: 429,
        });
        expect(!outcome.ok && outcome.message).toMatch(
          /^You've reached your monthly limit of \d+ retrievals/,
        );
      });
    });
  });
}
