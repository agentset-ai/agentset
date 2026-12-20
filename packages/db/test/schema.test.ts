/**
 * The Drizzle schema mirrors the Prisma client, not only the database
 * (`bun run db:check` proves the database side): every model, field order
 * (row objects, and so API JSON, keep Prisma's key order) and enum order
 * (z.enum / OpenAPI order).
 */
import { getTableColumns, isTable } from "drizzle-orm";
import { describe, expect, it } from "vitest";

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
