/**
 * Custom domain names on the dashboard's domain router against real
 * Postgres: names are stored trimmed and lowercase, a name another hosting
 * has in any case is refused, and the Vercel project keeps a name while
 * another hosting still has it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createSeeder, getTestPool } from "@agentset/test-utils";
import { vercelApiFake } from "@agentset/test-utils/fakes";

import type { ApiApp } from "../harness/api";
import { loadApiApp, resetState } from "../harness/api";

const loadModules = async () => {
  const { createCallerFactory } = await import("@/server/api/trpc");
  const { domainsRouter } = await import("@/server/api/routers/domains");
  const { db } = await import("@agentset/db/client");
  return { domains: createCallerFactory(domainsRouter), db };
};

const DOMAIN = "docs.names.example.test";

const domainRows = async () =>
  (
    await getTestPool().query<{ hostingId: string; slug: string }>(
      `SELECT "hostingId", slug FROM "Domain" ORDER BY slug`,
    )
  ).rows;

for (const region of ["us", "eu"] as const) {
  describe(`custom domain names (${region})`, () => {
    let app: ApiApp<Awaited<ReturnType<typeof loadModules>>>;

    const domains = () =>
      app.modules.domains({
        db: app.modules.db,
        headers: new Headers(),
        session: {
          user: { id: "namesadmin" },
          session: { id: "session-namesadmin" },
        } as never,
      });

    beforeAll(async () => {
      app = await loadApiApp(region, loadModules);
    });
    afterAll(() => app.dispose());

    beforeEach(async () => {
      await resetState();
      const seed = createSeeder();
      for (const org of ["namesorg", "namesotherorg"]) {
        await seed.organization({ id: org, slug: org });
        await seed.namespace({
          id: `${org}ns`,
          organizationId: org,
          name: "Docs",
          slug: "docs",
        });
        await seed.hosting({
          id: `${org}hosting`,
          namespaceId: `${org}ns`,
          slug: `${org}-docs`,
        });
      }
      await seed.user({ id: "namesadmin", email: "admin@example.test" });
      await seed.member({
        organizationId: "namesorg",
        userId: "namesadmin",
        role: "admin",
      });
    });

    it("stores the domain trimmed and lowercase", async () => {
      const created = await domains().add({
        namespaceId: "namesorgns",
        domain: ` ${DOMAIN.toUpperCase()} `,
      });

      expect(created.slug).toBe(DOMAIN);
      expect(await domainRows()).toEqual([
        { hostingId: "namesorghosting", slug: DOMAIN },
      ]);
      expect(vercelApiFake.requests).toEqual([
        expect.objectContaining({ method: "POST", body: { name: DOMAIN } }),
      ]);
    });

    it.each([
      ["in another case", DOMAIN, DOMAIN.toUpperCase()],
      ["stored in another case", "Docs.Names.Example.Test", DOMAIN],
    ])(
      "refuses another hosting's domain %s",
      async (_label, stored, domain) => {
        await createSeeder().domain({
          hostingId: "namesotherorghosting",
          slug: stored,
        });
        const before = await domainRows();

        await expect(
          domains().add({ namespaceId: "namesorgns", domain }),
        ).rejects.toMatchObject({
          code: "BAD_REQUEST",
          message: "Domain is already in use.",
        });
        expect(await domainRows()).toEqual(before);
        expect(vercelApiFake.requests).toEqual([]);
      },
    );

    it("keeps the project's domain while another hosting has it in another case", async () => {
      const seed = createSeeder();
      await seed.domain({
        hostingId: "namesorghosting",
        slug: DOMAIN.toUpperCase(),
      });
      await seed.domain({ hostingId: "namesotherorghosting", slug: DOMAIN });
      vercelApiFake.domains.set(DOMAIN, { verified: true });

      await domains().remove({ namespaceId: "namesorgns" });

      expect(await domainRows()).toEqual([
        { hostingId: "namesotherorghosting", slug: DOMAIN },
      ]);
      expect(vercelApiFake.domains.has(DOMAIN)).toBe(true);
      expect(vercelApiFake.requests).toEqual([]);
    });

    it("removes the project's domain when no other hosting has it", async () => {
      await createSeeder().domain({
        hostingId: "namesorghosting",
        slug: DOMAIN,
      });
      vercelApiFake.domains.set(DOMAIN, { verified: true });

      await domains().remove({ namespaceId: "namesorgns" });

      expect(await domainRows()).toEqual([]);
      expect(vercelApiFake.domains.has(DOMAIN)).toBe(false);
      expect(vercelApiFake.requests).toEqual([
        expect.objectContaining({ method: "DELETE" }),
      ]);
    });
  });
}
