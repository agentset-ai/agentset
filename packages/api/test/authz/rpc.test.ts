/**
 * The app router over the RPC mount as the dashboard calls it (real
 * Postgres and Redis): what a session receives on top of the G-authz
 * matrix. No namespace-returning procedure (public, or the dashboard's
 * views) hands a session a raw provider key (S-4), CRAWL header values
 * reach admins only (S-8), Dates come back
 * as Dates, and organization procedures take their organization from
 * `x-organization-id` only for members (X-2).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { ContractMeta, MemberRole } from "@agentset/api-contract";

import type { Outcome, RowIds } from "./matrix";
import type { UserAlias } from "./world";
import { loadAuthz, mountRouter } from "./harness";
import { SESSION_COOKIE } from "./matrix";
import { rows } from "./rows";
import {
  CRAWL_SECRET,
  PROVIDER_KEY,
  seedWorld,
  VECTOR_STORE_KEY,
  WORLD,
} from "./world";

const OWN: RowIds = {
  namespaceId: `ns_${WORLD.namespace}`,
  organizationId: `org_${WORLD.org}`,
  organizationSlug: WORLD.org,
};

/**
 * The dashboard's namespace views (no output schema to find them by);
 * `internal.namespaces.createDemo` returns managed configs only.
 */
const DASHBOARD_NAMESPACE_PROCEDURES = [
  "internal.namespaces.listForOrg",
  "internal.namespaces.getBySlug",
];

const ROLES: Record<MemberRole, number> = { member: 0, admin: 1, owner: 2 };
const USERS_BY_ROLE: [UserAlias, MemberRole][] = [
  ["member", "member"],
  ["admin", "admin"],
  ["owner", "owner"],
];

const masked = (secret: string) => `••••${secret.slice(-4)}`;

/** Whether `schema` is or contains `target` (zod 4 definitions). */
const carries = (
  schema: unknown,
  target: unknown,
  seen = new Set<unknown>(),
): boolean => {
  if (schema === target) return true;
  if (!schema || typeof schema !== "object" || seen.has(schema)) return false;
  seen.add(schema);
  const def = (schema as { _zod?: { def?: Record<string, unknown> } })._zod
    ?.def;
  if (!def) return false;
  const shape = def.shape as Record<string, unknown> | undefined;
  const options = def.options as unknown[] | undefined;
  return [
    def.element,
    def.innerType,
    def.in,
    def.out,
    ...(shape ? Object.values(shape) : []),
    ...(options ?? []),
  ].some((child) => carries(child, target, seen));
};

const headersFor = (
  user: UserAlias | undefined,
  organizationId: string | undefined = OWN.organizationId,
) => ({
  ...(organizationId && { "x-organization-id": organizationId }),
  ...(user && { cookie: `${SESSION_COOKIE}=${user}` }),
});

const okOutput = (path: string, outcome: Outcome) => {
  if (!outcome.ok) {
    throw new Error(
      `${path}: ${outcome.status} ${outcome.code} "${outcome.message}"`,
    );
  }
  return outcome.output;
};

for (const region of ["us", "eu"] as const) {
  describe(`RPC on the app router (${region})`, () => {
    let app: Awaited<ReturnType<typeof loadAuthz>>;
    let mounted: ReturnType<typeof mountRouter>;

    /** One call on a fresh world, with the row's seed. */
    const callAs = async (
      path: string,
      user: UserAlias | undefined,
      {
        input = rows[path]?.input?.(OWN),
        organizationId,
      }: { input?: unknown; organizationId?: string } = {},
    ) => {
      const seed = await seedWorld(region);
      await rows[path]?.seed?.(seed);
      return mounted.call(path, input, headersFor(user, organizationId));
    };

    const namespaceProcedures = () =>
      mounted.procedures.filter(({ procedure }) =>
        carries(procedure["~orpc"].outputSchema, app.modules.NamespaceSchema),
      );

    beforeAll(async () => {
      app = await loadAuthz(region);
      mounted = mountRouter(app.modules, app.modules.router);
    });
    afterAll(() => app.dispose());

    it("finds every namespace-returning procedure", () => {
      expect(namespaceProcedures().map((p) => p.path)).toEqual(
        expect.arrayContaining([
          "public.namespaces.list",
          "public.namespaces.create",
          "public.namespaces.get",
          "public.namespaces.update",
          "public.namespaces.updatePut",
          "public.namespaces.delete",
        ]),
      );
    });

    it("returns no raw provider apiKey to a session from any namespace-returning procedure (S-4)", async () => {
      const procedures = [
        ...namespaceProcedures(),
        ...mounted.procedures.filter(({ path }) =>
          DASHBOARD_NAMESPACE_PROCEDURES.includes(path),
        ),
      ];
      expect(procedures.map((p) => p.path)).toEqual(
        expect.arrayContaining(DASHBOARD_NAMESPACE_PROCEDURES),
      );
      for (const { path, procedure } of procedures) {
        const meta = procedure["~orpc"].meta as ContractMeta;
        for (const [user, role] of USERS_BY_ROLE) {
          if (ROLES[role] < ROLES[meta.minRole ?? "member"]) continue;
          const text = JSON.stringify(
            okOutput(`${path} × ${user}`, await callAs(path, user)),
          );

          expect(text, `${path} × ${user}`).not.toContain(VECTOR_STORE_KEY);
          expect(text, `${path} × ${user}`).not.toContain(PROVIDER_KEY);
          // the key is still there, masked: the asserts above saw a
          // config (sessions keep the configs they create with, RT-C2;
          // the create row brings a vector store only)
          expect(text, `${path} × ${user}`).toContain(
            `"apiKey":"${masked(VECTOR_STORE_KEY)}"`,
          );
          if (region === "us" && path !== "public.namespaces.create") {
            expect(text, `${path} × ${user}`).toContain(
              `"apiKey":"${masked(PROVIDER_KEY)}"`,
            );
          }
        }
      }
    });

    it.each(["public.ingestJobs.get", "public.ingestJobs.list"])(
      "masks CRAWL header values of %s for members only (S-8)",
      async (path) => {
        const asMember = JSON.stringify(
          okOutput(path, await callAs(path, "member")),
        );
        expect(asMember).not.toContain(CRAWL_SECRET);
        expect(asMember).toContain(`"Authorization":"${masked(CRAWL_SECRET)}"`);

        for (const user of ["admin", "owner"] as const) {
          const asAdmin = JSON.stringify(
            okOutput(path, await callAs(path, user)),
          );
          expect(asAdmin).toContain(`"Authorization":"${CRAWL_SECRET}"`);
        }
      },
    );

    it("revives Dates from Postgres over RPC", async () => {
      const namespace = okOutput(
        "namespaces.get",
        await callAs("public.namespaces.get", "member"),
      ) as { createdAt: unknown };
      const job = okOutput(
        "ingestJobs.get",
        await callAs("public.ingestJobs.get", "member"),
      ) as { createdAt: unknown };
      const hosting = okOutput(
        "hosting.get",
        await callAs("public.hosting.get", "member"),
      ) as { createdAt: unknown; updatedAt: unknown };

      for (const value of [
        namespace.createdAt,
        job.createdAt,
        hosting.createdAt,
        hosting.updatedAt,
      ]) {
        expect(value).toBeInstanceOf(Date);
        expect(Number.isNaN((value as Date).getTime())).toBe(false);
      }
    });

    describe("x-organization-id (X-2)", () => {
      const list = "public.namespaces.list";
      const ids = (output: unknown) =>
        (output as { id: string }[]).map((n) => n.id);

      it.each([
        ["prefixed", `org_${WORLD.org}`],
        ["raw", WORLD.org],
      ])("scopes a member to the %s organization id", async (_, id) => {
        const output = okOutput(
          list,
          await callAs(list, "member", { organizationId: id }),
        );
        expect(ids(output)).toContain(`ns_${WORLD.namespace}`);
        expect(ids(output)).not.toContain(`ns_${WORLD.otherNamespace}`);
      });

      it.each([
        ["a member, another organization's id", "member", WORLD.otherOrg],
        ["a non-member, the organization's id", "outsider", WORLD.org],
        ["a member, a missing organization", "member", "org_missing"],
      ] as const)("answers 404 for %s", async (_, user, organizationId) => {
        expect(await callAs(list, user, { organizationId })).toEqual({
          ok: false,
          code: "not_found",
          status: 404,
          message: "Organization not found",
        });
      });

      it("answers 400 without the header", async () => {
        expect(
          await callAs(list, "member", { organizationId: "" }),
        ).toMatchObject({
          ok: false,
          code: "bad_request",
          status: 400,
          message: "Missing organization",
        });
      });

      it("ignores the header on namespace procedures", async () => {
        // the namespace decides the organization, not the header
        const output = okOutput(
          "namespaces.get",
          await callAs("public.namespaces.get", "member", {
            organizationId: `org_${WORLD.otherOrg}`,
          }),
        );
        expect(output).toMatchObject({ id: `ns_${WORLD.namespace}` });
      });
    });
  });
}
