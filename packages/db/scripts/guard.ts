/**
 * Connection rules of the scripts that read or change a production database
 * (migrate.ts and baseline.ts read DIRECT_URL, status.ts DATABASE_URL_RO,
 * packages/api/scripts/repair-b11.ts DATABASE_URL). The target is the
 * script's first argument, never read from the environment:
 *   - eu: an EU region host, TLS verified against the Supabase CA;
 *   - us: not an EU region host, TLS verified against the Supabase CA;
 *   - local: a loopback host (test harness, db:check), no TLS.
 * Every target: a postgresql:// URL with no query parameters: pg applies
 * them over the TLS config and the host (`?sslmode=`, `?host=`). migrate.ts
 * and baseline.ts also take `self-host` (`bun db:deploy`, a self-hosted
 * deployment's own database): any host, TLS as its URL says, except a
 * Supabase host (the documented self-host database), which gets the
 * Supabase CA and the same no-query-parameters rule as us/eu. us and eu:
 * port 5432, the Supabase session pooler (IPv4; never the 6543 transaction
 * pooler). us, eu and self-host on Supabase: the connection must report TLS
 * in pg_stat_ssl before anything runs. Exported as
 * `@agentset/db/script-guard` for scripts in other packages.
 */
import type pg from "pg";

import { EU_DATABASE_HOST_PATTERN } from "@agentset/utils/region-guard";

import { getSupabaseSslConfig } from "../src/ssl";
import { errorSummary, ScriptError } from "./utils";

export { ScriptError };

export const TARGETS = ["us", "eu", "local"] as const;
/** migrate.ts / baseline.ts only: a self-hosted deployment's own database. */
export const SELF_HOST = "self-host";
export type Target = (typeof TARGETS)[number] | typeof SELF_HOST;

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The environment variable a script reads its connection string from. */
export type UrlVariable = "DIRECT_URL" | "DATABASE_URL" | "DATABASE_URL_RO";

export const parseTarget = (
  value: string | undefined,
  { selfHost = false } = {},
): Target => {
  const targets: readonly Target[] = selfHost
    ? [...TARGETS, SELF_HOST]
    : TARGETS;
  const target = targets.find((t) => t === value);
  if (!target) throw new ScriptError(`usage: <${targets.join("|")}>`);
  return target;
};

/** pg client config for the target, or a ScriptError naming the rule. */
export const clientConfig = (
  target: Target,
  raw: string | undefined,
  name: UrlVariable = "DIRECT_URL",
): pg.ClientConfig => {
  if (!raw) throw new ScriptError(`${name} is required`);
  if (!URL.canParse(raw)) {
    throw new ScriptError(`${name} is not a valid URL`);
  }
  const url = new URL(raw);
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") {
    throw new ScriptError(`${name} must be a postgresql:// URL`);
  }
  // the migration lock and the timeouts are session state
  if (url.port === "6543") {
    throw new ScriptError(
      `${name} uses the transaction pooler (6543): use the session pooler (5432)`,
    );
  }
  if (target === SELF_HOST) {
    const ssl = getSupabaseSslConfig(raw);
    if (!ssl) return { connectionString: raw };
    if (url.search) {
      throw new ScriptError(
        `self-host: ${name} points to Supabase and must not have query parameters: TLS is set here`,
      );
    }
    return { connectionString: raw, ssl };
  }
  if (url.search) {
    throw new ScriptError(
      `${name} must not have query parameters: TLS is set here`,
    );
  }

  const host = url.hostname.toLowerCase();
  if (target === "local") {
    if (!LOOPBACK_HOSTS.has(host)) {
      throw new ScriptError(`local: ${name} must point to a loopback host`);
    }
    return { connectionString: raw };
  }

  const isEuHost = EU_DATABASE_HOST_PATTERN.test(host);
  if (target === "eu" && !isEuHost) {
    throw new ScriptError(`eu: ${name} does not point to an EU region host`);
  }
  if (target === "us" && isEuHost) {
    throw new ScriptError(`us: ${name} points to an EU region host`);
  }
  const ssl = getSupabaseSslConfig(raw);
  if (!ssl) {
    throw new ScriptError(`${target}: no CA for this host in src/ssl.ts`);
  }
  if (url.port !== "" && url.port !== "5432") {
    throw new ScriptError(
      `${target}: ${name} must use port 5432 (the session pooler)`,
    );
  }
  return { connectionString: raw, ssl };
};

/**
 * us and eu, and self-host when clientConfig set TLS (a Supabase host): the
 * live connection must use TLS.
 */
export const assertTls = async (
  target: Target,
  client: Pick<pg.Client, "query">,
  { ssl }: Pick<pg.ClientConfig, "ssl"> = {},
) => {
  if (target === "local" || (target === SELF_HOST && !ssl)) return;
  const { rows } = await client.query<{ ssl: boolean | null }>(
    "SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()",
  );
  if (rows[0]?.ssl !== true) {
    throw new ScriptError(`${target}: connection is not using TLS`);
  }
};

/**
 * Target (argv[2]) and client config (DIRECT_URL unless named) of a script;
 * prints the broken rule and exits 1 otherwise.
 */
export const scriptConnection = (
  script: string,
  name: UrlVariable = "DIRECT_URL",
  { selfHost = false } = {},
) => {
  try {
    const target = parseTarget(process.argv[2], { selfHost });
    return {
      target,
      config: clientConfig(target, process.env[name], name),
    };
  } catch (error) {
    console.error(`${script}: ${errorSummary(error)}`);
    process.exit(1);
  }
};
