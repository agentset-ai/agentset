/**
 * scripts/repair-b11.ts against this worker's harness database, run as the
 * lead runs it per region (a child `bun` process reading DATABASE_URL,
 * target `local`): dry run changes nothing, apply repairs exactly the rows
 * the predicate matches (and rolls back when rows still match after the
 * update), a rerun repairs none, and the output carries counts only.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

import { HostingSchema } from "@agentset/api-contract/schemas/hosting";
import { createSeeder, getTestPool } from "@agentset/test-utils";
import { getHarnessConfig } from "@agentset/test-utils/config";
import { databaseUrl, workerDatabaseName } from "@agentset/test-utils/pg";
import { DEFAULT_RERANKER } from "@agentset/validation";

const PACKAGE_DIR = fileURLToPath(new URL("../..", import.meta.url));
const URL_ = databaseUrl(getHarnessConfig(), workerDatabaseName());

// stored rerank configs; "json-null" is written as JSON null below
const ROWS = {
  "limit-only": { limit: 5 },
  "null-model": { model: null, limit: 3 },
  "empty-object": {},
  "sql-null": null,
  "json-null": null,
  "model-and-limit": { model: "cohere:rerank-v4.0-fast", limit: 7 },
  "model-only": { model: "cohere:rerank-v3.5" },
} as const;
type RowName = keyof typeof ROWS;

const REPAIRED: Partial<Record<RowName, unknown>> = {
  "limit-only": { limit: 5, model: DEFAULT_RERANKER },
  "null-model": { limit: 3, model: DEFAULT_RERANKER },
  "empty-object": { model: DEFAULT_RERANKER },
};

const idOf = (name: RowName) => `hb11${name.replaceAll("-", "")}`;

const run = (args: string[], env: Record<string, string | undefined> = {}) => {
  const result = spawnSync("bun", ["scripts/repair-b11.ts", ...args], {
    cwd: PACKAGE_DIR,
    // eslint-disable-next-line no-restricted-properties -- the child inherits PATH and the harness env
    env: { ...process.env, DATABASE_URL: URL_, ...env },
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  const output = `${result.stdout}${result.stderr}`;
  // counts only: no id, slug or stored value
  expect(output).not.toMatch(/hb11|cohere|"limit"/);
  return { status: result.status, stdout: result.stdout.trim(), output };
};

const snapshot = async () => {
  const { rows } = await getTestPool().query<{
    id: string;
    rerankConfig: unknown;
    updatedAt: Date;
  }>(
    `SELECT id, "rerankConfig", "updatedAt" FROM "Hosting"
      WHERE id LIKE 'hb11%' ORDER BY id`,
  );
  return rows;
};

const configs = async () =>
  Object.fromEntries(
    (await snapshot()).map((row) => [row.id, row.rerankConfig]),
  );

beforeAll(async () => {
  const seed = createSeeder();
  await seed.organization({ id: "orgb11", slug: "org-b11" });
  for (const [name, rerankConfig] of Object.entries(ROWS)) {
    const namespaceId = `nsb11${name.replaceAll("-", "")}`;
    await seed.namespace({
      id: namespaceId,
      organizationId: "orgb11",
      slug: `ns-${name}`,
    });
    await seed.hosting({
      id: idOf(name as RowName),
      namespaceId,
      slug: `b11-${name}`,
      rerankConfig,
    });
  }
  await getTestPool().query(
    `UPDATE "Hosting" SET "rerankConfig" = 'null'::jsonb WHERE id = $1`,
    [idOf("json-null")],
  );
});

describe("repair-b11.ts", () => {
  it.each([
    [["local"], "usage"],
    [["local", "--apply", "--dry-run"], "usage"],
    [["local", "--force"], "usage"],
    [["prod", "--dry-run"], "usage: <us|eu|local>"],
  ])("refuses %j and changes nothing", async (args, message) => {
    const before = await snapshot();
    const { status, output } = run(args);
    expect(status).toBe(1);
    expect(output).toContain(message);
    expect(await snapshot()).toEqual(before);
  });

  it("reads DATABASE_URL (not DIRECT_URL)", () => {
    const { status, output } = run(["local", "--dry-run"], {
      DATABASE_URL: undefined,
      DIRECT_URL: URL_,
    });
    expect(status).toBe(1);
    expect(output).toContain("DATABASE_URL is required");
  });

  it("local: refuses a host that is not loopback", () => {
    const { status, output } = run(["local", "--dry-run"], {
      DATABASE_URL: "postgresql://u:p@db.example.test:5432/postgres",
    });
    expect(status).toBe(1);
    expect(output).toContain(
      "local: DATABASE_URL must point to a loopback host",
    );
  });

  it("apply: rolls back when rows still match after the update", async () => {
    const pool = getTestPool();
    // stands in for an update that leaves rows broken: keeps the old config,
    // and records each touched row in a side table, which only a commit of
    // the script's transaction would keep
    await pool.query(`CREATE TABLE hb11_touched (id text NOT NULL)`);
    await pool.query(`
      CREATE FUNCTION hb11_keep_config() RETURNS trigger AS $$
      BEGIN
        INSERT INTO hb11_touched (id) VALUES (OLD.id);
        NEW."rerankConfig" := OLD."rerankConfig";
        RETURN NEW;
      END
      $$ LANGUAGE plpgsql`);
    await pool.query(`
      CREATE TRIGGER hb11_keep_config BEFORE UPDATE ON "Hosting"
      FOR EACH ROW EXECUTE FUNCTION hb11_keep_config()`);
    try {
      const before = await snapshot();

      const apply = run(["local", "--apply"]);
      expect(apply.status).toBe(1);
      expect(apply.output).toContain(
        "repair-b11 (local, apply): failed (rolled back: 3 matched, 3 updated, 3 still match)",
      );
      expect(await snapshot()).toEqual(before);
      const { rows } = await pool.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM hb11_touched`,
      );
      expect(rows[0]!.count).toBe(0);
    } finally {
      await pool.query(`DROP TRIGGER hb11_keep_config ON "Hosting"`);
      await pool.query(`DROP FUNCTION hb11_keep_config()`);
      await pool.query(`DROP TABLE hb11_touched`);
    }
  });

  it("dry run, apply, rerun: repairs the matching rows once", async () => {
    const before = await snapshot();

    const dryRun = run(["local", "--dry-run"]);
    expect(dryRun).toMatchObject({
      status: 0,
      stdout: "repair-b11 (local, dry run): 3 hosting rows match",
    });
    expect(await snapshot()).toEqual(before);

    const apply = run(["local", "--apply"]);
    expect(apply).toMatchObject({
      status: 0,
      stdout: "repair-b11 (local, apply): 3 matched, 3 repaired, 0 match after",
    });
    const after = await snapshot();
    expect(after.map((row) => row.updatedAt)).toEqual(
      before.map((row) => row.updatedAt),
    );
    const expected = Object.fromEntries(
      before.map((row) => {
        const name = (Object.keys(ROWS) as RowName[]).find(
          (n) => idOf(n) === row.id,
        )!;
        return [row.id, REPAIRED[name] ?? row.rerankConfig];
      }),
    );
    expect(await configs()).toEqual(expected);
    // every stored config now reads as the output schema's rerankConfig
    for (const config of Object.values(expected)) {
      expect(HostingSchema.shape.rerankConfig.safeParse(config).success).toBe(
        true,
      );
    }

    expect(run(["local", "--dry-run"]).stdout).toBe(
      "repair-b11 (local, dry run): 0 hosting rows match",
    );
    expect(run(["local", "--apply"]).stdout).toBe(
      "repair-b11 (local, apply): 0 matched, 0 repaired, 0 match after",
    );
    expect(await snapshot()).toEqual(after);
  });
});
