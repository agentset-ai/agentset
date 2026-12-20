/**
 * The harness catches what it is for: run over a sample router (real
 * middleware and Prisma), it passes as built and fails on each planted
 * mistake.
 */
import type { AnyRouter } from "@orpc/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Variant } from "./sample-router";
import { loadAuthz, mountRouter } from "./harness";
import { matrixFailures, restKeyPathFailures, rowFailures } from "./matrix";
import { loadSampleModules, sampleRows } from "./sample-router";
import { seedWorld } from "./world";

describe("G-authz harness self-test", () => {
  let app: Awaited<
    ReturnType<typeof loadAuthz<Awaited<ReturnType<typeof loadSampleModules>>>>
  >;

  const mount = (variant: Variant = {}) =>
    mountRouter(app.modules, app.extra(variant) as AnyRouter);

  const failuresOf = async (variant: Variant, only: string[]) => {
    const { procedures, call } = mount(variant);
    return matrixFailures({
      procedures,
      rows: sampleRows,
      call,
      reset: seedWorld,
      only,
    });
  };

  beforeAll(async () => {
    app = await loadAuthz("us", loadSampleModules);
  });
  afterAll(() => app.dispose());

  it("passes the sample router as built", async () => {
    const { procedures, call, handleRest } = mount();
    expect(procedures.map((p) => p.path).sort()).toEqual(
      Object.keys(sampleRows).sort(),
    );
    expect(rowFailures(procedures, sampleRows)).toEqual([]);
    const outcomes: string[] = [];
    expect(
      await matrixFailures({
        procedures,
        rows: sampleRows,
        call: async (...args) => {
          const outcome = await call(...args);
          outcomes.push(outcome.ok ? "ok" : String(outcome.status));
          return outcome;
        },
        reset: seedWorld,
      }),
    ).toEqual([]);
    // 3 namespace procedures × 8 principals, 3 organization ones × 7
    expect(outcomes).toHaveLength(45);
    expect(outcomes.filter((o) => o === "ok")).toHaveLength(16);
    expect(await restKeyPathFailures(handleRest, procedures)).toEqual([]);
  });

  it("fails a procedure without a row and a row without a procedure", () => {
    const { procedures } = mount();
    const { "internal.webhooks.list": _, ...rows } = sampleRows;
    expect(
      rowFailures(procedures, {
        ...rows,
        "internal.nope": { scope: "organization", minRole: "member" },
      }),
    ).toEqual([
      "internal.webhooks.list: no authz row",
      "internal.nope: row without a procedure",
    ]);
  });

  it("fails a row whose minRole or scope differs from the procedure", () => {
    const { procedures } = mount();
    expect(
      rowFailures(procedures, {
        ...sampleRows,
        "public.namespaces.delete": {
          ...sampleRows["public.namespaces.delete"]!,
          minRole: "member",
        },
        "public.namespaces.get": {
          ...sampleRows["public.namespaces.get"]!,
          scope: "organization",
        },
      }),
    ).toEqual([
      "public.namespaces.get: row scope organization does not fit /v1/namespace/{namespaceId}",
      "public.namespaces.delete: row says minRole member, meta says admin",
    ]);
  });

  it("fails a row whose scope differs from a procedure without a route", () => {
    const { procedures } = mount();
    expect(
      rowFailures(procedures, {
        ...sampleRows,
        "internal.webhooks.remove": {
          ...sampleRows["internal.webhooks.remove"]!,
          scope: "namespace",
        },
      }),
    ).toEqual([
      "internal.webhooks.remove: row says scope namespace, meta says organization",
    ]);
  });

  it("fails a user-scoped procedure that takes an input", async () => {
    const [{ internalUser }, { z }] = await Promise.all([
      import("../../src/orpc/internal"),
      import("zod/v4"),
    ]);
    const procedure = internalUser
      .input(z.object({ orgSlug: z.string() }))
      .handler(() => null);
    expect(
      rowFailures([{ path: "internal.me", procedure }], {
        "internal.me": { scope: "user", minRole: "member" },
      }),
    ).toEqual(["internal.me: user-scoped procedure takes an input"]);
  });

  it("refuses a lazy router section, whose procedures it can't list", () => {
    const router = app.extra() as Record<string, AnyRouter>;
    const { lazy } = app.modules.orpcServer;
    expect(() =>
      mountRouter(app.modules, {
        ...router,
        internal: lazy(() => Promise.resolve({ default: router.internal! })),
      }),
    ).toThrow("lazy router at internal");
  });

  it("fails a procedure without the role check", async () => {
    expect(
      await failuresOf({ drop: "role" }, ["internal.webhooks.remove"]),
    ).toEqual([
      `internal.webhooks.remove × member: expected 403 forbidden "You don't have permission to do this in this organization.", got ok`,
    ]);
  });

  it("fails a procedure without the membership check", async () => {
    expect(
      await failuresOf({ drop: "membership" }, ["internal.webhooks.list"]),
    ).toEqual([
      `internal.webhooks.list × non-member: expected 404 not_found "Organization not found", got ok`,
      `internal.webhooks.list × other org's id: expected 404 not_found "Organization not found", got ok`,
    ]);
  });

  it("fails a raw provider apiKey for any session (S-4)", async () => {
    expect(
      await failuresOf({ leak: "S-4" }, ["public.namespaces.get"]),
    ).toEqual([
      "public.namespaces.get × member: leaks raw provider apiKey (S-4)",
      "public.namespaces.get × admin: leaks raw provider apiKey (S-4)",
      "public.namespaces.get × owner: leaks raw provider apiKey (S-4)",
    ]);
  });

  it("fails raw CRAWL header values for a member (S-8)", async () => {
    expect(
      await failuresOf({ leak: "S-8" }, ["public.ingestJobs.get"]),
    ).toEqual([
      "public.ingestJobs.get × member: leaks raw CRAWL header value (S-8)",
    ]);
  });

  it("fails a webhook secret in a list (RT-S3)", async () => {
    expect(
      await failuresOf({ leak: "RT-S3" }, ["internal.webhooks.list"]),
    ).toEqual([
      "internal.webhooks.list × member: leaks webhook secret (RT-S3)",
      "internal.webhooks.list × admin: leaks webhook secret (RT-S3)",
      "internal.webhooks.list × owner: leaks webhook secret (RT-S3)",
    ]);
  });

  it("fails a REST handler that serves key paths", async () => {
    const { procedures, handleRest } = mountRouter(
      app.modules,
      app.extra() as AnyRouter,
      { ...app.modules.restHandlerOptions(), filter: undefined },
    );
    const failures = await restKeyPathFailures(handleRest, procedures);
    expect(failures.map((f) => f.split(": ")[0])).toEqual([
      "POST http://localhost:3000/api/internal/webhooks/list",
      "POST http://api.localhost:3000/internal/webhooks/list",
      "POST http://localhost:3000/api/internal/webhooks/remove",
      "POST http://api.localhost:3000/internal/webhooks/remove",
    ]);
  });
});
