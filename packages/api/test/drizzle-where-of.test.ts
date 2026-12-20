/**
 * packages/api (and jobs) keep exactOptionalPropertyTypes off (52 errors in
 * 32 files across engine, storage, emails, webhooks, test-utils); Drizzle
 * ports use `whereOf` instead, which rejects possibly-undefined filter
 * values (R1) with the flag off too.
 */
import { EmptyFilter } from "drizzle-orm";
import { describe, expect, expectTypeOf, it } from "vitest";

import type { Db } from "@agentset/db/drizzle";
import { opt, whereOf } from "@agentset/db/drizzle";

describe("whereOf without exactOptionalPropertyTypes", () => {
  it("accepts opt(), conditional spreads and defined values", () => {
    const tenantId = undefined as string | undefined;
    const where = whereOf({
      namespaceId: "ns",
      tenantId: opt(tenantId),
      ...(tenantId ? { name: { ilike: "%x%" } } : {}),
    });
    expect(where).toEqual({ namespaceId: "ns", tenantId: EmptyFilter });
  });

  it("rejects values that may be undefined (R1)", () => {
    const tenantId = undefined as string | undefined;
    // @ts-expect-error -- R1: `tenantId` may be undefined
    whereOf({ namespaceId: "ns", tenantId });
    // @ts-expect-error -- R1 inside AND
    whereOf({ AND: [{ tenantId }] });
    // @ts-expect-error -- R1 inside an operator
    whereOf({ id: { in: tenantId && [tenantId] } });
  });

  it("is accepted by an RQBv2 where", () => {
    const list = (db: Db, tenantId?: string) =>
      db.query.document.findMany({
        where: whereOf({ namespaceId: "ns", tenantId: opt(tenantId) }),
      });
    expectTypeOf(list).toBeFunction();
  });
});
