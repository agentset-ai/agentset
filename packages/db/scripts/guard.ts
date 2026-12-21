/**
 * Connection rules of the scripts that read or change a production database
 * (migrate.ts and baseline.ts read DIRECT_URL, status.ts DATABASE_URL_RO,
 * packages/api/scripts/repair-b11.ts DATABASE_URL). The target is the
 * script's first argument, never read from the environment:
 *   - eu: an EU region host, TLS verified against the Supabase CA;
 *   - us: not an EU region host, TLS verified against the Supabase CA;
 *   - local: a loopback host (test harness, db:check), no TLS.
 * Every target: a postgresql:// URL with no query parameters: pg applies
 * them over the TLS config and the host (`?sslmode=`, `?host=`). us and eu:
 * port 5432, the Supabase session pooler (IPv4; never the 6543 transaction
 * pooler), and the connection must sit on a TLS socket with a verified
 * certificate before anything runs. Exported as `@agentset/db/script-guard`
 * for scripts in other packages.
 */
import type pg from "pg";

import { EU_DATABASE_HOST_PATTERN } from "@agentset/utils/region-guard";

import { getSupabaseSslConfig } from "../src/ssl";
import { errorSummary, ScriptError } from "./utils";

export { ScriptError };

export const TARGETS = ["us", "eu", "local"] as const;
export type Target = (typeof TARGETS)[number];

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The environment variable a script reads its connection string from. */
export type UrlVariable = "DIRECT_URL" | "DATABASE_URL" | "DATABASE_URL_RO";

export const parseTarget = (value: string | undefined): Target => {
  const target = TARGETS.find((t) => t === value);
  if (!target) throw new ScriptError(`usage: <${TARGETS.join("|")}>`);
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
  if (url.search) {
    throw new ScriptError(
      `${name} must not have query parameters: TLS is set here`,
    );
  }
  if (url.port === "6543") {
    throw new ScriptError(
      `${name} uses the transaction pooler (6543): use the session pooler (5432)`,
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

// pg's own socket, not in its types
type WithSocket = {
  connection?: {
    stream?: { encrypted?: boolean; authorized?: boolean } | undefined;
  };
};

/**
 * us and eu: the client's socket must be TLS with a verified certificate.
 * Checked here, not with pg_stat_ssl: behind the Supabase pooler that view
 * describes the pooler's link to Postgres, not this connection.
 */
export const assertTls = (target: Target, client: pg.Client | WithSocket) => {
  if (target === "local") return;
  const stream = (client as WithSocket).connection?.stream;
  if (stream?.encrypted !== true || stream.authorized !== true) {
    throw new ScriptError(`${target}: connection is not using verified TLS`);
  }
};

/**
 * Target (argv[2]) and client config (DIRECT_URL unless named) of a script;
 * prints the broken rule and exits 1 otherwise.
 */
export const scriptConnection = (
  script: string,
  name: UrlVariable = "DIRECT_URL",
) => {
  try {
    const target = parseTarget(process.argv[2]);
    return {
      target,
      config: clientConfig(target, process.env[name], name),
    };
  } catch (error) {
    console.error(`${script}: ${errorSummary(error)}`);
    process.exit(1);
  }
};
