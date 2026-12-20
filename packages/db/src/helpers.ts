/**
 * Query helpers that keep Prisma → Drizzle ports mechanical and encode the
 * hazard rules R1–R10 (docs/ops/drizzle.md).
 */
import type { SQL, SQLWrapper } from "drizzle-orm";
import { EmptyFilter, sql } from "drizzle-orm";

import { NotFoundError } from "./errors";

/**
 * R1: Prisma skipped `undefined` filters; an RQBv2 `where` throws on them.
 * `{ tenantId: opt(tenantId) }` skips the filter when the value is undefined.
 * `null` is NOT skipped and NOT `IS NULL` (R3: write `{ isNull: true }`).
 */
export const opt = <T>(value: T): Exclude<T, undefined> | EmptyFilter =>
  value === undefined ? EmptyFilter : (value as Exclude<T, undefined>);

type IsOptional<T, K extends keyof T> =
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  {} extends Pick<T, K> ? true : false;

type FilterLeaf =
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | Date
  | SQLWrapper
  | ((...args: never[]) => unknown);

/**
 * A filter object in which no required key may hold `undefined` (keys from
 * a conditional spread stay optional), at any depth.
 */
export type DefinedFilter<T> = T extends FilterLeaf
  ? T
  : T extends readonly (infer U)[]
    ? readonly DefinedFilter<U>[]
    : {
        [K in keyof T]: IsOptional<T, K> extends true
          ? DefinedFilter<Exclude<T[K], undefined>>
          : undefined extends T[K]
            ? never
            : DefinedFilter<T[K]>;
      };

/**
 * R1 as a type check for packages that cannot enable
 * `exactOptionalPropertyTypes` (api, jobs: the flag would also check every
 * workspace package they import from source). Returns the filter unchanged;
 * a value whose type includes `undefined` is a compile error:
 *
 *   where: whereOf({ namespaceId, tenantId: opt(tenantId) })   // ok
 *   where: whereOf({ namespaceId, tenantId })                  // error
 */
export const whereOf = <T>(filter: T & DefinedFilter<T>): T => filter;

/** Prisma `{ increment: n }`: `set({ col: increment(t.col, n) })`. */
export const increment = (column: SQLWrapper, by: number | SQL = 1) =>
  sql<number>`${column} + ${by}`;

/** Prisma `{ decrement: n }`: `set({ col: decrement(t.col, n) })`. */
export const decrement = (column: SQLWrapper, by: number | SQL = 1) =>
  sql<number>`${column} - ${by}`;

/** Prisma `{ push: v }` on a text[] column (works on a NULL array too). */
export const arrayAppend = (column: SQLWrapper, value: string) =>
  sql<string[]>`array_append(${column}, ${value})`;

/**
 * Escapes LIKE/ILIKE wildcards (Postgres' default escape character is the
 * backslash): `{ name: { ilike: `%${escapeLike(q)}%` } }` = Prisma
 * `contains` + `mode: "insensitive"`.
 */
export const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

/**
 * R8: Prisma `update`/`delete` threw P2025 on a missing row; Drizzle returns
 * `[]`. Pass the builder with `.returning(...)`:
 * `await updateOrThrow(db.update(t).set(v).where(eq(t.id, id)).returning({ id: t.id }))`.
 */
export const updateOrThrow = async <T>(
  query: PromiseLike<T[]>,
  message?: string,
): Promise<T> => {
  const [row] = await query;
  if (row === undefined) throw new NotFoundError(message);
  return row;
};
