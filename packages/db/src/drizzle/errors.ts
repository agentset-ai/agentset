/**
 * Postgres error helpers for Drizzle call sites (replacing Prisma's P2002 /
 * P2025 checks, rule R8).
 *
 * Drizzle wraps driver errors in `DrizzleQueryError` with the pg
 * `DatabaseError` at `.cause`; PGlite throws another class. Match on the
 * SQLSTATE `code`, never with `instanceof`.
 */

export interface PgErrorFields {
  code?: string;
  constraint?: string;
  detail?: string;
  table?: string;
}

const MAX_CAUSE_DEPTH = 3;

/** The first error in the `.cause` chain that carries a SQLSTATE code. */
export const pgCause = (error: unknown): PgErrorFields | undefined => {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth++) {
    if (typeof current !== "object" || current === null) return undefined;
    if (typeof (current as PgErrorFields).code === "string") {
      return current;
    }
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
};

/** 23505; with `constraint`, only a violation of that index/constraint. */
export const isUniqueViolation = (error: unknown, constraint?: string) => {
  const cause = pgCause(error);
  return (
    cause?.code === "23505" &&
    (constraint === undefined || cause.constraint === constraint)
  );
};

/** 23503; with `constraint`, only a violation of that foreign key. */
export const isForeignKeyViolation = (error: unknown, constraint?: string) => {
  const cause = pgCause(error);
  return (
    cause?.code === "23503" &&
    (constraint === undefined || cause.constraint === constraint)
  );
};

/** Replaces Prisma's P2025 ("record not found") for reads and writes. */
export class NotFoundError extends Error {
  readonly code = "not_found";

  constructor(message = "Record not found") {
    super(message);
    this.name = "NotFoundError";
  }
}

/** `findUniqueOrThrow` replacement: RQB `findFirst` returns `undefined`. */
export const firstOrThrow = <T>(
  row: T | null | undefined,
  message?: string,
) => {
  if (row === undefined || row === null) throw new NotFoundError(message);
  return row;
};
