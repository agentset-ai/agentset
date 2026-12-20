/**
 * Connection rules of the scripts that change a database (migrate.ts,
 * baseline.ts), as scripts/ci/db-migrate.ts has them for Prisma. The target
 * is the script's first argument, never read from the environment:
 *   - eu: an EU region host, TLS verified against the Supabase CA;
 *   - us: not an EU region host, TLS verified against the Supabase CA;
 *   - local: a loopback host (test harness, db:check), no TLS.
 * Every target: a postgresql:// DIRECT_URL on the direct/session port (never
 * the 6543 transaction pooler) with no query parameters: pg applies them
 * over the TLS config and the host (`?sslmode=`, `?host=`). us and eu
 * connections must then report TLS in pg_stat_ssl before anything runs.
 */
import type pg from "pg";

import { EU_DATABASE_HOST_PATTERN } from "@agentset/utils/region-guard";

import { getSupabaseSslConfig } from "../src/ssl";
import { errorSummary, ScriptError } from "./utils";

export const TARGETS = ["us", "eu", "local"] as const;
export type Target = (typeof TARGETS)[number];

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const parseTarget = (value: string | undefined): Target => {
  const target = TARGETS.find((t) => t === value);
  if (!target) throw new ScriptError(`usage: <${TARGETS.join("|")}>`);
  return target;
};

/** pg client config for the target, or a ScriptError naming the rule. */
export const clientConfig = (
  target: Target,
  raw: string | undefined,
): pg.ClientConfig => {
  if (!raw) throw new ScriptError("DIRECT_URL is required");
  if (!URL.canParse(raw)) {
    throw new ScriptError("DIRECT_URL is not a valid URL");
  }
  const url = new URL(raw);
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new ScriptError("DIRECT_URL must be a postgresql:// URL");
  }
  if (url.search) {
    throw new ScriptError(
      "DIRECT_URL must not have query parameters: TLS is set here",
    );
  }
  if (url.port === "6543") {
    throw new ScriptError(
      "DIRECT_URL uses the transaction pooler (6543): use the session pooler (5432)",
    );
  }

  const host = url.hostname.toLowerCase();
  if (target === "local") {
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new ScriptError("local: DIRECT_URL must point to a loopback host");
    }
    return { connectionString: raw };
  }

  const isEuHost = EU_DATABASE_HOST_PATTERN.test(host);
  if (target === "eu" && !isEuHost) {
    throw new ScriptError("eu: DIRECT_URL does not point to an EU region host");
  }
  if (target === "us" && isEuHost) {
    throw new ScriptError("us: DIRECT_URL points to an EU region host");
  }
  const ssl = getSupabaseSslConfig(raw);
  if (!ssl) {
    throw new ScriptError(`${target}: no CA for this host in src/ssl.ts`);
  }
  return { connectionString: raw, ssl };
};

/** us and eu: the live connection must use TLS. */
export const assertTls = async (
  target: Target,
  client: Pick<pg.Client, "query">,
) => {
  if (target === "local") return;
  const { rows } = await client.query<{ ssl: boolean | null }>(
    "SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()",
  );
  if (rows[0]?.ssl !== true) {
    throw new ScriptError(`${target}: connection is not using TLS`);
  }
};

/**
 * Target (argv[2]) and client config (DIRECT_URL) of a script; prints the
 * broken rule and exits 1 otherwise.
 */
export const scriptConnection = (script: string) => {
  try {
    const target = parseTarget(process.argv[2]);
    return { target, config: clientConfig(target, process.env.DIRECT_URL) };
  } catch (error) {
    console.error(`${script}: ${errorSummary(error)}`);
    process.exit(1);
  }
};
