import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createSeeder, getTestPool } from "@agentset/test-utils";
import { engineProviders } from "@agentset/test-utils/fakes";

import type { ApiApp } from "../harness/api";
import { loadApiApp, readJson, resetState } from "../harness/api";

const KEYS = { us: "agentset_nscreateus", eu: "agentset_eu_nscreateeu" };

const TURBOPUFFER_EU = {
  provider: "TURBOPUFFER",
  apiKey: "tpuf-customer-key",
  region: "aws-eu-central-1",
} as const;

const MANAGED_EMBEDDING = {
  provider: "MANAGED_OPENAI",
  model: "text-embedding-3-large",
} as const;

const BYO_MESSAGE =
  "EU namespaces need your own Turbopuffer or Pinecone credentials";

const loadServices = async () => ({
  create: await import("@agentset/api/services/namespaces/create"),
  errors: await import("@agentset/api/errors"),
});

const namespaceRows = async () =>
  (
    await getTestPool().query<{
      name: string;
      slug: string;
      organizationId: string;
      embeddingConfig: unknown;
      vectorStoreConfig: unknown;
    }>(
      `SELECT name, slug, "organizationId", "embeddingConfig", "vectorStoreConfig"
       FROM namespace ORDER BY slug`,
    )
  ).rows;

for (const region of ["us", "eu"] as const) {
  describe(`namespace create (${region})`, () => {
    let app: ApiApp<Awaited<ReturnType<typeof loadServices>>>;
    const createNamespace = (body: unknown) =>
      app.fetch({
        method: "POST",
        path: "/v1/namespace",
        headers: { authorization: `Bearer ${KEYS[region]}` },
        body: body as Record<string, unknown>,
      });

    beforeAll(async () => {
      app = await loadApiApp(region, loadServices);
    });
    afterAll(() => app.dispose());

    beforeEach(async () => {
      await resetState();
      const seed = createSeeder();
      await seed.organization({ id: "orgcreate" });
      await seed.organizationApiKey({
        organizationId: "orgcreate",
        key: KEYS[region],
      });
    });

    it("creates the namespace row", async () => {
      const body =
        region === "eu"
          ? { name: "Docs", slug: "docs", vectorStoreConfig: TURBOPUFFER_EU }
          : { name: "Docs", slug: "docs" };

      const res = await createNamespace(body);
      const json = await readJson(res);

      expect(res.status).toBe(201);
      expect(json.data).toMatchObject({
        id: expect.stringMatching(/^ns_[a-z][a-z0-9]{23}$/),
        name: "Docs",
        slug: "docs",
        organizationId: "org_orgcreate",
      });

      const rows = await namespaceRows();
      if (region === "us") {
        // B-6: US API-key callers keep the managed defaults, nothing stored
        expect(rows).toEqual([
          {
            name: "Docs",
            slug: "docs",
            organizationId: "orgcreate",
            embeddingConfig: null,
            vectorStoreConfig: null,
          },
        ]);
      } else {
        expect(rows).toEqual([
          {
            name: "Docs",
            slug: "docs",
            organizationId: "orgcreate",
            embeddingConfig: MANAGED_EMBEDDING,
            vectorStoreConfig: TURBOPUFFER_EU,
          },
        ]);
        // the customer's store was checked with a throwaway write
        expect(
          engineProviders.calls.filter((c) => c.provider === "turbopuffer"),
        ).toEqual([
          expect.objectContaining({
            op: "write",
            namespace: "_agentset_test",
          }),
          expect.objectContaining({
            op: "deleteAll",
            namespace: "_agentset_test",
          }),
        ]);
      }
    });

    it("rejects a taken slug with 409", async () => {
      const body =
        region === "eu"
          ? { name: "Docs", slug: "docs", vectorStoreConfig: TURBOPUFFER_EU }
          : { name: "Docs", slug: "docs" };
      expect((await createNamespace(body)).status).toBe(201);

      const res = await createNamespace(body);

      expect(res.status).toBe(409);
      expect((await readJson(res)).error).toMatchObject({
        code: "conflict",
        message: 'The slug "docs" is already in use.',
      });
      expect(await namespaceRows()).toHaveLength(1);
    });

    if (region === "eu") {
      it("requires your own vector store", async () => {
        const res = await createNamespace({ name: "Docs", slug: "docs" });

        expect(res.status).toBe(422);
        expect(JSON.stringify(await readJson(res))).toContain(BYO_MESSAGE);
        expect(await namespaceRows()).toEqual([]);
      });

      it("rejects a store the provider refuses", async () => {
        const res = await createNamespace({
          name: "Docs",
          slug: "docs",
          vectorStoreConfig: { ...TURBOPUFFER_EU, apiKey: "invalid-key" },
        });

        expect(res.status).toBe(400);
        expect((await readJson(res)).error?.message).toBe(
          "Failed to validate vector store config, make sure the API key is valid",
        );
        expect(await namespaceRows()).toEqual([]);
      });
    }

    it("createNamespace stores the region's columns", async () => {
      const { create, errors } = app.modules;

      await create.createNamespace({
        name: "Service",
        slug: "service",
        organizationId: "orgcreate",
        embeddingConfig: MANAGED_EMBEDDING,
        vectorStoreConfig:
          region === "eu"
            ? TURBOPUFFER_EU
            : { provider: "MANAGED_TURBOPUFFER" },
      });

      expect(await namespaceRows()).toEqual([
        {
          name: "Service",
          slug: "service",
          organizationId: "orgcreate",
          embeddingConfig: region === "eu" ? MANAGED_EMBEDDING : null,
          vectorStoreConfig: region === "eu" ? TURBOPUFFER_EU : null,
        },
      ]);

      if (region === "eu") {
        const managed = create.createNamespace({
          name: "Managed",
          slug: "managed",
          organizationId: "orgcreate",
          embeddingConfig: MANAGED_EMBEDDING,
          vectorStoreConfig: { provider: "MANAGED_TURBOPUFFER" },
        });
        await expect(managed).rejects.toBeInstanceOf(errors.AgentsetApiError);
        await expect(managed).rejects.toMatchObject({ code: "bad_request" });
        expect(await namespaceRows()).toHaveLength(1);
      }
    });
  });
}
