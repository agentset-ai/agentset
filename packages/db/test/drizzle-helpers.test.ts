import { EmptyFilter, sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import {
  arrayAppend,
  decrement,
  escapeLike,
  firstOrThrow,
  increment,
  ingestJob,
  isForeignKeyViolation,
  isUniqueViolation,
  namespace,
  NotFoundError,
  opt,
  pgCause,
  updateOrThrow,
  whereOf,
} from "../src/drizzle/client";
import { createId } from "../src/schema/id";

const dialect = new PgDialect();
const render = (query: Parameters<PgDialect["sqlToQuery"]>[0]) =>
  dialect.sqlToQuery(query);

describe("createId", () => {
  it("has Prisma's cuid v1 shape and is unique", () => {
    const ids = Array.from({ length: 10_000 }, createId);
    for (const id of ids.slice(0, 100)) expect(id).toMatch(/^c[a-z0-9]{24}$/);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("sorts by creation time across milliseconds", async () => {
    const first = createId();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(createId().slice(0, 9) > first.slice(0, 9)).toBe(true);
  });
});

describe("opt", () => {
  it("maps only undefined to EmptyFilter", () => {
    expect(opt(undefined)).toBe(EmptyFilter);
    expect(opt("t1")).toBe("t1");
    expect(opt(0)).toBe(0);
    expect(opt(null)).toBeNull();
  });
});

describe("whereOf", () => {
  it("returns the filter unchanged", () => {
    const filter = { namespaceId: "ns", tenantId: opt(undefined) };
    expect(whereOf(filter)).toBe(filter);
  });

  it("rejects values that may be undefined (exactOptionalPropertyTypes on)", () => {
    const tenantId = undefined as string | undefined;
    const statuses = [] as string[];
    whereOf({
      namespaceId: "ns",
      tenantId: opt(tenantId),
      AND: [{ status: { in: statuses } }],
      ...(tenantId ? { name: { ilike: "%x%" } } : {}),
    });
    // @ts-expect-error -- R1: `tenantId` may be undefined
    whereOf({ namespaceId: "ns", tenantId });
    // @ts-expect-error -- R1 at depth
    whereOf({ OR: [{ id: { eq: tenantId } }] });
  });
});

describe("increment / decrement / arrayAppend", () => {
  it("render column arithmetic and array_append with bound values", () => {
    expect(render(increment(namespace.totalDocuments))).toEqual({
      sql: '"namespace"."totalDocuments" + $1',
      params: [1],
    });
    expect(render(decrement(namespace.totalPages, 2.5))).toEqual({
      sql: '"namespace"."totalPages" - $1',
      params: [2.5],
    });
    expect(
      render(decrement(namespace.totalPages, sql`${namespace.totalDocuments}`)),
    ).toEqual({
      sql: '"namespace"."totalPages" - "namespace"."totalDocuments"',
      params: [],
    });
    expect(render(arrayAppend(ingestJob.workflowRunsIds, "run_1"))).toEqual({
      sql: 'array_append("ingest_job"."workflowRunsIds", $1)',
      params: ["run_1"],
    });
  });
});

describe("escapeLike", () => {
  it("escapes LIKE wildcards and the escape character", () => {
    expect(escapeLike("50%_off\\")).toBe("50\\%\\_off\\\\");
    expect(escapeLike("plain")).toBe("plain");
  });
});

describe("Postgres error helpers", () => {
  const unique = Object.assign(new Error("duplicate key"), {
    code: "23505",
    constraint: "namespace_organizationId_slug_key",
  });
  const foreignKey = Object.assign(new Error("fk"), {
    code: "23503",
    constraint: "namespace_organizationId_fkey",
  });
  const wrapped = (cause: unknown) =>
    Object.assign(new Error("Failed query"), { cause });

  it("pgCause walks the cause chain to the first SQLSTATE", () => {
    expect(pgCause(wrapped(unique))).toBe(unique);
    expect(pgCause(wrapped(wrapped(unique)))).toBe(unique);
    expect(pgCause(new Error("no code"))).toBeUndefined();
    expect(pgCause("boom")).toBeUndefined();
    expect(pgCause(undefined)).toBeUndefined();
  });

  it("isUniqueViolation / isForeignKeyViolation, optionally by constraint", () => {
    expect(isUniqueViolation(wrapped(unique))).toBe(true);
    expect(
      isUniqueViolation(wrapped(unique), "namespace_organizationId_slug_key"),
    ).toBe(true);
    expect(isUniqueViolation(wrapped(unique), "Hosting_slug_key")).toBe(false);
    expect(isUniqueViolation(wrapped(foreignKey))).toBe(false);
    expect(isForeignKeyViolation(wrapped(foreignKey))).toBe(true);
    expect(isForeignKeyViolation(wrapped(foreignKey), "other_fkey")).toBe(
      false,
    );
    expect(isForeignKeyViolation(wrapped(unique))).toBe(false);
  });

  it("firstOrThrow / updateOrThrow throw NotFoundError (code not_found)", async () => {
    expect(firstOrThrow({ id: "a" })).toEqual({ id: "a" });
    expect(firstOrThrow(0)).toBe(0);
    expect(() => firstOrThrow(undefined)).toThrow(NotFoundError);
    expect(() => firstOrThrow(null, "namespace")).toThrow("namespace");

    await expect(
      updateOrThrow(Promise.resolve([{ id: "a" }])),
    ).resolves.toEqual({ id: "a" });
    const error = await updateOrThrow(Promise.resolve([])).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error).toMatchObject({ code: "not_found", name: "NotFoundError" });
  });
});
