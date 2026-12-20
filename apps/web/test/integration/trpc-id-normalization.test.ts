/**
 * L2-11: the tRPC routers take namespace ids with or without their public
 * prefix (`ns_`), because features moved to oRPC hand out prefixed ids
 * while the rest of the dashboard still calls tRPC. Every id input is
 * checked from the router itself, and each router resolves the same rows
 * from either form (real Postgres and Redis, external services faked).
 * Webhook namespace ids are stored raw. The routers of ingest jobs,
 * documents, uploads, hosting and domains moved to oRPC in L2-13.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createSeeder, getTestPool } from "@agentset/test-utils";

import type { ApiApp } from "../harness/api";
import { loadApiApp, resetState } from "../harness/api";

const loadRouter = async () => {
  const { createCallerFactory } = await import("@/server/api/trpc");
  const { appRouter } = await import("@/server/api/root");
  const { db } = await import("@agentset/db/client");
  return { appRouter, createCaller: createCallerFactory(appRouter), db };
};

type Modules = Awaited<ReturnType<typeof loadRouter>>;
type Caller = ReturnType<Modules["createCaller"]>;

const ORG = "idnormorg";
/** An admin, and no owner: createWebhook only emails an owner, with `after()`. */
const ADMIN = "idnormadmin";
const RAW = { ns: "idnormns" };

type Form = "raw" | "prefixed";

const idsOf = (form: Form) => ({
  namespaceId: form === "raw" ? RAW.ns : `ns_${RAW.ns}`,
});

type Ids = ReturnType<typeof idsOf>;

const seedWorld = async (region: "us" | "eu") => {
  const seed = createSeeder();
  await seed.organization({ id: ORG, slug: ORG, plan: "pro" });
  await seed.user({ id: ADMIN, email: "admin@idnorm.example.test" });
  await seed.member({ organizationId: ORG, userId: ADMIN, role: "admin" });
  await seed.namespace({
    id: RAW.ns,
    organizationId: ORG,
    slug: RAW.ns,
    embeddingConfig: {
      provider: "MANAGED_OPENAI",
      model: "text-embedding-3-large",
    },
    vectorStoreConfig:
      region === "eu"
        ? {
            provider: "TURBOPUFFER",
            apiKey: "tpuf-idnorm-key",
            region: "aws-eu-central-1",
          }
        : { provider: "MANAGED_TURBOPUFFER" },
  });
};

const webhookNamespaceIds = async () =>
  (
    await getTestPool().query<{ namespaceId: string }>(
      `SELECT "namespaceId" FROM "NamespaceWebhook" ORDER BY "namespaceId"`,
    )
  ).rows.map((row) => row.namespaceId);

interface Case {
  name: string;
  call: (caller: Caller, ids: Ids) => Promise<unknown>;
  /** The call found the seeded rows; default: it resolved. */
  check?: (result: unknown) => void | Promise<void>;
}

const CASES: Case[] = [
  {
    name: "webhook.create",
    call: (c, { namespaceId }) =>
      c.webhook.create({
        organizationId: ORG,
        name: "Idnorm",
        url: "https://hooks.example.test/idnorm",
        triggers: ["document.ready"],
        namespaceIds: [namespaceId],
      }),
    check: async (result) => {
      expect(result).toMatchObject({ namespaceIds: [RAW.ns] });
      expect(await webhookNamespaceIds()).toEqual([RAW.ns]);
    },
  },
];

/** Input keys that hold a prefixed-id kind, and the prefix each takes. */
const ID_KEYS = { namespaceId: "ns_" } as const;

interface ShapeSchema {
  shape?: Record<string, { parse: (value: unknown) => unknown }>;
}

for (const region of ["us", "eu"] as const) {
  describe(`tRPC id normalization (${region})`, () => {
    let app: ApiApp<Modules>;
    const caller = () =>
      app.modules.createCaller({
        db: app.modules.db,
        headers: new Headers(),
        session: {
          user: { id: ADMIN },
          session: { id: `session-${ADMIN}` },
        } as never,
      });

    beforeAll(async () => {
      app = await loadApiApp(region, loadRouter);
    });
    afterAll(() => app.dispose());

    beforeEach(async () => {
      await resetState();
      await seedWorld(region);
    });

    it("normalizes every namespace id input", () => {
      const procedures = app.modules.appRouter._def
        .procedures as unknown as Record<
        string,
        { _def: { inputs: ShapeSchema[] } }
      >;
      const checked: string[] = [];
      const failures: string[] = [];
      for (const [path, procedure] of Object.entries(procedures)) {
        for (const input of procedure._def.inputs) {
          for (const [key, field] of Object.entries(input.shape ?? {})) {
            if (key === "namespaceIds") {
              checked.push(`${path}.${key}`);
              const parsed = field.parse([`ns_${RAW.ns}`, RAW.ns]);
              if (JSON.stringify(parsed) !== JSON.stringify([RAW.ns, RAW.ns])) {
                failures.push(`${path}.${key}: ${JSON.stringify(parsed)}`);
              }
              continue;
            }
            const prefix = (ID_KEYS as Record<string, string | undefined>)[key];
            if (!prefix) continue;
            checked.push(`${path}.${key}`);
            for (const value of [`${prefix}abc`, "abc"]) {
              const parsed = field.parse(value);
              if (parsed !== "abc") {
                failures.push(`${path}.${key}: ${value} → ${String(parsed)}`);
              }
            }
          }
        }
      }

      expect(failures).toEqual([]);
      // every router with these ids (the list grows with a new procedure)
      expect(new Set(checked.map((p) => p.split(".")[0]))).toEqual(
        new Set(["webhook"]),
      );
      expect(checked.length).toBeGreaterThanOrEqual(2);
    });

    for (const form of ["raw", "prefixed"] as const) {
      it.each(CASES)(`$name resolves ${form} ids`, async ({ call, check }) => {
        const result = await call(caller(), idsOf(form));
        await check?.(result);
      });
    }

    it("stores raw namespace ids when a webhook is updated", async () => {
      const seed = createSeeder();
      await seed.webhook({ id: "idnormhook", organizationId: ORG });
      const updated = await caller().webhook.update({
        organizationId: ORG,
        webhookId: "idnormhook",
        namespaceIds: [`ns_${RAW.ns}`],
      });

      expect(updated).toMatchObject({ namespaceIds: [RAW.ns] });
      expect(await webhookNamespaceIds()).toEqual([RAW.ns]);
    });
  });
}
