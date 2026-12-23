/**
 * A fake `drizzleDb` for unit tests: relational reads go to the given
 * `query.<table>.findFirst/findMany` fakes; core writes
 * (`insert(t).values(v)`, `update(t).set(v).where(c)`, `delete(t).where(c)`,
 * each awaited directly or through `.returning()`) are recorded with their
 * table name and the `where` rendered as SQL, and resolve to the rows
 * `onWrite` returns. `transaction(fn)` runs `fn` with the same fake.
 */
import type { SQL, Table } from "drizzle-orm";
import { getTableName } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const dialect = new PgDialect();

export interface FakeWrite {
  op: "insert" | "update" | "delete";
  table: string;
  values?: unknown;
  where?: { sql: string; params: unknown[] };
}

type Query = Record<string, Record<string, (...args: never[]) => unknown>>;

export const createDrizzleFake = <Q extends Query>({
  query,
  onWrite = () => [],
}: {
  query: Q;
  onWrite?: (write: FakeWrite) => unknown[];
}) => {
  const writes: FakeWrite[] = [];

  // runs once, when awaited or on `.returning()`
  const statement = (write: FakeWrite) => {
    const run = () => {
      writes.push(write);
      return Promise.resolve(onWrite(write));
    };
    return {
      returning: () => run(),
      then: <T>(
        resolve: (rows: unknown[]) => T,
        reject?: (error: unknown) => T,
      ) => run().then(resolve, reject),
    };
  };
  const render = (condition: SQL) => {
    const { sql, params } = dialect.sqlToQuery(condition);
    return { sql, params };
  };

  const db = {
    query,
    writes,
    insert: (table: Table) => ({
      values: (values: unknown) =>
        statement({ op: "insert", table: getTableName(table), values }),
    }),
    update: (table: Table) => ({
      set: (values: unknown) => ({
        where: (condition: SQL) =>
          statement({
            op: "update",
            table: getTableName(table),
            values,
            where: render(condition),
          }),
      }),
    }),
    delete: (table: Table) => ({
      where: (condition: SQL) =>
        statement({
          op: "delete",
          table: getTableName(table),
          where: render(condition),
        }),
    }),
    transaction: <T>(fn: (tx: unknown) => Promise<T>) => fn(db),
  };
  return db;
};
