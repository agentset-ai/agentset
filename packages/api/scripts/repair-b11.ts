/**
 * B-11 data repair: hosting rows whose rerank config has no `model` (a PATCH
 * with `rerankLimit` alone on a hosting without a rerank config stored
 * `{limit}`, and every read of the hosting answered 422 since). Sets the
 * default reranker, the one the chat and search already used for them (the
 * engine's default), and keeps the stored limit. Run by hand per region
 * after scripts/ops/pg-dump.sh:
 *
 *   DATABASE_URL=postgresql://... bun scripts/repair-b11.ts <us|eu|local> --dry-run
 *   DATABASE_URL=postgresql://... bun scripts/repair-b11.ts <us|eu|local> --apply
 *
 * --dry-run counts the matching rows and changes nothing. --apply repairs
 * them in one transaction and commits only if the same predicate then
 * matches no row; a rerun repairs 0 rows. `updatedAt` is left as it was.
 * The target decides the connection rules (@agentset/db/script-guard, as
 * migrate.ts): us and eu need the region's direct/session URL (no query
 * parameters, never the 6543 transaction pooler) and get TLS verified,
 * checked on the live connection; local is loopback only. Prints counts
 * only, never row contents.
 */
import pg from "pg";

import {
  assertTls,
  scriptConnection,
  ScriptError,
} from "@agentset/db/script-guard";
import { DEFAULT_RERANKER } from "@agentset/validation";

const SCRIPT = "repair-b11";
const MODES = { "--dry-run": "dry run", "--apply": "apply" } as const;
type Mode = keyof typeof MODES;

const isMode = (value: string | undefined): value is Mode =>
  value !== undefined && Object.hasOwn(MODES, value);

// a config object without a string model; SQL NULL and JSON null are a
// missing config, which reads as the defaults
const BROKEN = `jsonb_typeof("rerankConfig") = 'object'
  AND jsonb_typeof("rerankConfig" -> 'model') IS DISTINCT FROM 'string'`;

// ScriptError messages, else class and SQLSTATE/errno code: driver
// messages can quote values
const failure = (error: unknown) => {
  if (error instanceof ScriptError) return error.message;
  const name = error instanceof Error ? error.constructor.name : "error";
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? `${name}, code ${code}` : name;
};

const countBroken = async (client: pg.Client) => {
  const { rows } = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM "Hosting" WHERE ${BROKEN}`,
  );
  return rows[0]!.count;
};

const [, , , modeArg, ...extra] = process.argv;
if (!isMode(modeArg) || extra.length > 0) {
  console.error(
    `${SCRIPT}: usage: repair-b11.ts <us|eu|local> --dry-run|--apply`,
  );
  process.exit(1);
}
const mode = modeArg;

const { target, config } = scriptConnection(SCRIPT, "DATABASE_URL");
const label = `${SCRIPT} (${target}, ${MODES[mode]})`;
const client = new pg.Client(config);

try {
  await client.connect();
  await assertTls(target, client);
  await client.query("SET lock_timeout = '10s'");
  await client.query("SET statement_timeout = '5min'");

  if (mode === "--dry-run") {
    console.log(`${label}: ${await countBroken(client)} hosting rows match`);
  } else {
    await client.query("BEGIN");
    try {
      const before = await countBroken(client);
      const { rowCount } = await client.query(
        `UPDATE "Hosting"
            SET "rerankConfig" = "rerankConfig" || jsonb_build_object('model', $1::text)
          WHERE ${BROKEN}`,
        [DEFAULT_RERANKER],
      );
      const repaired = rowCount ?? 0;
      const after = await countBroken(client);
      if (after !== 0 || repaired !== before) {
        throw new ScriptError(
          `rolled back: ${before} matched, ${repaired} updated, ${after} still match`,
        );
      }
      await client.query("COMMIT");
      console.log(
        `${label}: ${before} matched, ${repaired} repaired, ${after} match after`,
      );
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }
} catch (error) {
  console.error(`${label}: failed (${failure(error)})`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
