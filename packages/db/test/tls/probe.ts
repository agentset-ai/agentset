/**
 * Runs inside the bun container of test/tls/run.sh (Linux, the bun version
 * deploy.yml uses), on an internal docker network where the Supabase pooler
 * names below resolve to local Postgres containers only:
 *   - TLS_HOST: TLS, certificate chain root → intermediate → server, the
 *     server certificate naming TLS_HOST and US_HOST only;
 *   - OTHER_HOST: the same server, a name its certificate doesn't have;
 *   - PLAIN_HOST: no TLS.
 * Checks that the us/eu connection config of scripts/guard.ts makes
 * node-postgres verify the chain and the host name (verify-full), and that
 * status.ts / migrate.ts fail closed. Prints one line per check.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import pg from "pg";

import { assertTls, clientConfig } from "../../scripts/guard";

const TLS_HOST = "aws-0-eu-central-1.pooler.supabase.com";
const US_HOST = "aws-0-us-east-1.pooler.supabase.com";
const OTHER_HOST = "aws-0-eu-west-1.pooler.supabase.com";
const PLAIN_HOST = "aws-0-eu-north-1.pooler.supabase.com";
// run.sh starts both servers with this password
const PASSWORD = "tls-probe-7f3a";
const TEST_CA = readFileSync("/certs/root.crt", "utf8");

const url = (host: string) =>
  `postgresql://postgres:${PASSWORD}@${host}:5432/postgres`;

let failed = 0;
const report = (ok: boolean, check: string, detail: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${check}: ${detail}`);
};

const errorCode = (error: unknown) => {
  const e = error as { code?: string; message?: string };
  return e.code ?? e.message ?? String(error);
};

/** Connects with the guard's config for `target`, the CA optionally swapped. */
const tryConnect = async (
  target: "us" | "eu",
  host: string,
  ca?: string,
): Promise<{ ok: true; detail: string } | { ok: false; detail: string }> => {
  const config = clientConfig(target, url(host));
  if (ca) config.ssl = { ...(config.ssl as object), ca };
  const client = new pg.Client(config);
  try {
    await client.connect();
    assertTls(target, client);
    const { rows } = await client.query<{ version: string; cipher: string }>(
      "SELECT version, cipher FROM pg_stat_ssl WHERE pid = pg_backend_pid()",
    );
    return { ok: true, detail: `${rows[0]?.version} ${rows[0]?.cipher}` };
  } catch (error) {
    return { ok: false, detail: errorCode(error) };
  } finally {
    await client.end().catch(() => undefined);
  }
};

const expectConnects = async (
  check: string,
  ...args: Parameters<typeof tryConnect>
) => {
  const result = await tryConnect(...args);
  report(result.ok, check, result.detail);
};

const expectRefused = async (
  check: string,
  pattern: RegExp,
  ...args: Parameters<typeof tryConnect>
) => {
  const result = await tryConnect(...args);
  report(!result.ok && pattern.test(result.detail), check, result.detail);
};

console.log(
  `bun ${process.versions.bun} on ${process.platform}/${process.arch}`,
);

await expectConnects(
  "eu, test CA: chain and host verified, verified TLS socket",
  "eu",
  TLS_HOST,
  TEST_CA,
);
await expectConnects(
  "us, test CA: chain and host verified, verified TLS socket",
  "us",
  US_HOST,
  TEST_CA,
);
await expectRefused(
  "eu, Supabase CA from src/ssl.ts: untrusted chain refused",
  /CERT|ISSUER|SIGNATURE|VERIFY/i,
  "eu",
  TLS_HOST,
);
await expectRefused(
  "us, Supabase CA from src/ssl.ts: untrusted chain refused",
  /CERT|ISSUER|SIGNATURE|VERIFY/i,
  "us",
  US_HOST,
);
await expectRefused(
  "eu, test CA, name not in the certificate: refused",
  /ALTNAME|HOST|IDENTITY|NAME/i,
  "eu",
  OTHER_HOST,
  TEST_CA,
);
await expectRefused(
  "eu, server without TLS: refused",
  /does not support SSL/i,
  "eu",
  PLAIN_HOST,
);

const cli = (
  script: string,
  target: string,
  variable: string,
  host: string,
) => {
  const result = spawnSync("bun", [`scripts/${script}.ts`, target], {
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CI: "true",
      BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
      [variable]: url(host),
    },
    encoding: "utf8",
  });
  const output = `${result.stdout}${result.stderr}`.trim();
  report(
    result.status === 1 && !output.includes(host) && !output.includes(PASSWORD),
    `${script}.ts ${target} → ${host === PLAIN_HOST ? "no TLS" : "untrusted chain"}: exit ${result.status}, no host in the log`,
    output.split("\n").at(-1) ?? "",
  );
};

cli("status", "eu", "DATABASE_URL_RO", TLS_HOST);
cli("migrate", "eu", "DIRECT_URL", TLS_HOST);
cli("migrate", "us", "DIRECT_URL", US_HOST);
cli("status", "eu", "DATABASE_URL_RO", PLAIN_HOST);
cli("migrate", "eu", "DIRECT_URL", PLAIN_HOST);

console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
