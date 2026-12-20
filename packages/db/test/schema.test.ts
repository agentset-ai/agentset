/**
 * The Drizzle schema mirrors the Prisma client, not only the database
 * (`bun run db:check` proves the database side): every model, field order
 * (row objects, and so API JSON, keep Prisma's key order) and enum order
 * (z.enum / OpenAPI order).
 */
import { getTableColumns, isTable } from "drizzle-orm";
import { describe, expect, expectTypeOf, it } from "vitest";

import type * as P from "../generated/client";
import type * as T from "../src/types";
import { Prisma } from "../generated/client";
import * as prismaEnums from "../generated/enums";
import * as enums from "../src/schema/enums";
import { relations } from "../src/schema/relations";
import * as schema from "../src/schema/schema";

const tables = Object.entries(schema).flatMap(([key, value]) =>
  isTable(value) ? [[key, value] as const] : [],
);
const models = Object.values(Prisma.ModelName);
const lowerFirst = (name: string) => name[0]!.toLowerCase() + name.slice(1);

describe("Drizzle schema vs Prisma client", () => {
  it("has one table per Prisma model", () => {
    expect(tables.map(([key]) => key).sort()).toEqual(
      models.map(lowerFirst).sort(),
    );
  });

  it.each(models)("%s: same fields in Prisma's order", (model) => {
    const table = (schema as Record<string, unknown>)[lowerFirst(model)];
    const fields = (Prisma as unknown as Record<string, object>)[
      `${model}ScalarFieldEnum`
    ];
    expect(Object.keys(getTableColumns(table as never))).toEqual(
      Object.keys(fields!),
    );
  });

  it("enum objects keep Prisma's order; pgEnum gets the database order", () => {
    for (const name of Object.keys(prismaEnums)) {
      expect(Object.keys((enums as Record<string, object>)[name]!)).toEqual(
        Object.keys((prismaEnums as Record<string, object>)[name]!),
      );
    }
    const dbOrders = Object.entries(enums).filter(([key]) =>
      key.endsWith("_DB_ORDER"),
    );
    expect(dbOrders).toHaveLength(Object.keys(prismaEnums).length);
    for (const [, values] of dbOrders) {
      expect(new Set(values as readonly string[]).size).toBe(
        (values as readonly string[]).length,
      );
    }
  });

  it("defines relations for every table", () => {
    expect(Object.keys(relations).sort()).toEqual(
      tables.map(([key]) => key).sort(),
    );
  });
});

// Services still return Prisma rows into code typed with the Drizzle row
// types (@agentset/db/types), so every Prisma row must fit its Drizzle type.
// Webhook.triggers is the exception: JsonValue in Prisma, string[] here.
describe("Drizzle row types vs Prisma rows", () => {
  it("each Prisma row fits the Drizzle row type", () => {
    expectTypeOf<P.User>().toExtend<T.User>();
    expectTypeOf<P.Session>().toExtend<T.Session>();
    expectTypeOf<P.Account>().toExtend<T.Account>();
    expectTypeOf<P.Verification>().toExtend<T.Verification>();
    expectTypeOf<P.Organization>().toExtend<T.Organization>();
    expectTypeOf<P.Member>().toExtend<T.Member>();
    expectTypeOf<P.Invitation>().toExtend<T.Invitation>();
    expectTypeOf<P.OrganizationApiKey>().toExtend<T.OrganizationApiKey>();
    expectTypeOf<P.Namespace>().toExtend<T.Namespace>();
    expectTypeOf<P.Hosting>().toExtend<T.Hosting>();
    expectTypeOf<P.Domain>().toExtend<T.Domain>();
    expectTypeOf<P.Connection>().toExtend<T.Connection>();
    expectTypeOf<P.IngestJob>().toExtend<T.IngestJob>();
    expectTypeOf<P.Document>().toExtend<T.Document>();
    expectTypeOf<P.NamespaceWebhook>().toExtend<T.NamespaceWebhook>();
    expectTypeOf<Omit<P.Webhook, "triggers">>().toExtend<
      Omit<T.Webhook, "triggers">
    >();
  });
});
