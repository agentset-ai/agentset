#!/usr/bin/env bash
# Restore point before an approved prod DB operation (docs/ops/migrations.md).
# Run locally from the main checkout, never in CI: dumps stay on this machine.
#
#   scripts/ops/pg-dump.sh <us|eu> [--env-file <file>] [-- <pg_dump args>]
#
# Reads DIRECT_URL (session pooler), else DATABASE_URL, from the region's env
# file (us: .env, eu: .env.eu.local at the repo root). Dumps schema public in
# custom format to ~/agentset-backups/<region>-<UTC timestamp>.dump
# (AGENTSET_BACKUP_DIR overrides the folder). Only some tables:
#   scripts/ops/pg-dump.sh eu -- -t public.document -t public.namespace
#
# Supabase hosts are verified against the CA in packages/db/src/ssl.ts
# (verify-full); EU refuses anything else. pg_dump must be at least the
# server's major version: PG_BIN=<dir> picks a client (e.g. Postgres.app
# /Applications/Postgres.app/Contents/Versions/17/bin).
set -euo pipefail

usage() {
  echo "usage: $0 <us|eu> [--env-file <file>] [-- <pg_dump args>]" >&2
  exit 2
}

root="$(cd "$(dirname "$0")/../.." && pwd)"
region="${1:-}"
case "$region" in
  us) env_file="$root/.env" ;;
  eu) env_file="$root/.env.eu.local" ;;
  *) usage ;;
esac
shift

while [ $# -gt 0 ]; do
  case "$1" in
    --env-file)
      [ $# -ge 2 ] || usage
      env_file="$2"
      shift 2
      ;;
    --)
      shift
      break
      ;;
    *) usage ;;
  esac
done

[ -f "$env_file" ] || { echo "env file not found: $env_file" >&2; exit 1; }
command -v bun >/dev/null || { echo "bun is required" >&2; exit 1; }

bin="${PG_BIN:+$PG_BIN/}"
for tool in pg_dump pg_restore psql; do
  command -v "${bin}$tool" >/dev/null || { echo "${bin}$tool not found" >&2; exit 1; }
done

umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Parse the URL in an empty environment (no exported DATABASE_URL leaking in)
# from an empty folder (no automatic .env loading). Credentials go to a
# passfile, never to argv; other fields come back tab-separated.
# shellcheck disable=SC2016 # JS template literals, not shell expansions
info="$(
  cd "$work" && env -i PATH="$PATH" HOME="$HOME" \
    WORK="$work" REGION="$region" ROOT="$root" \
    bun --env-file="$env_file" -e '
      const { WORK, REGION, ROOT } = process.env;
      const source = process.env.DIRECT_URL ? "DIRECT_URL" : "DATABASE_URL";
      const raw = process.env[source];
      const die = (message) => { console.error(message); process.exit(1); };
      if (!raw) die("neither DIRECT_URL nor DATABASE_URL is set in the env file");

      let url;
      try { url = new URL(raw); } catch { die(`${source} is not a valid URL`); }
      if (url.port === "6543") {
        die(`${source} is the transaction pooler (6543): set DIRECT_URL to the session pooler (5432)`);
      }

      // the CA lookup only answers for EU, by host suffix
      process.env.NEXT_PUBLIC_DEPLOYMENT_REGION = "eu";
      const { getDatabaseSslConfig } = await import(`${ROOT}/packages/db/src/ssl.ts`);
      const { EU_DATABASE_HOST_PATTERN } = await import(`${ROOT}/packages/utils/src/region-guard.ts`);

      const isEuHost = EU_DATABASE_HOST_PATTERN.test(url.hostname);
      if (REGION === "eu" && !isEuHost) die(`${source} is not an EU region host`);
      if (REGION === "us" && isEuHost) die(`${source} is an EU region host`);

      const ca = getDatabaseSslConfig(raw)?.ca;
      if (REGION === "eu" && typeof ca !== "string") {
        die("EU needs a Supabase host: TLS is verified against the CA in packages/db/src/ssl.ts");
      }
      if (typeof ca === "string") await Bun.write(`${WORK}/ca.crt`, ca);

      const user = decodeURIComponent(url.username);
      const database = decodeURIComponent(url.pathname.slice(1)) || "postgres";
      const escape = (value) => value.replace(/[\\:]/g, (c) => `\\${c}`);
      await Bun.write(
        `${WORK}/pgpass`,
        [url.hostname, url.port || "5432", database, user, decodeURIComponent(url.password)]
          .map(escape)
          .join(":") + "\n",
      );
      console.log([source, url.hostname, url.port || "5432", user, database].join("\t"));
    '
)"
IFS=$'\t' read -r source host port user database <<<"$info"
chmod 600 "$work/pgpass"

export PGHOST="$host" PGPORT="$port" PGUSER="$user" PGDATABASE="$database"
export PGPASSFILE="$work/pgpass" PGAPPNAME="agentset-pg-dump" PGCONNECT_TIMEOUT=15
if [ -f "$work/ca.crt" ]; then
  export PGSSLMODE=verify-full PGSSLROOTCERT="$work/ca.crt"
else
  export PGSSLMODE=require
fi
unset PGOPTIONS PGSERVICE

server="$("${bin}psql" -X -w -A -t -c 'show server_version_num')"
client="$("${bin}pg_dump" --version | sed -E 's/[^0-9]*([0-9]+).*/\1/')"
if [ "$client" -lt $((server / 10000)) ]; then
  echo "pg_dump $client is older than the server ($((server / 10000))): install a newer client or set PG_BIN" >&2
  exit 1
fi

dir="${AGENTSET_BACKUP_DIR:-$HOME/agentset-backups}"
mkdir -p "$dir"
chmod 700 "$dir"
out="$dir/$region-$(date -u +%Y%m%dT%H%M%SZ).dump"

echo "Dumping $region ($source, $host, TLS $PGSSLMODE) to $out"
"${bin}pg_dump" -w --format=custom --schema=public --lock-wait-timeout=30s \
  --file="$out" "$@"

tables="$("${bin}pg_restore" --list "$out" | grep -c ' TABLE DATA ' || true)"
size="$(du -h "$out" | cut -f1 | tr -d ' ')"
sum="$(shasum -a 256 "$out" | cut -d' ' -f1)"
echo "Restore point: $out ($size, $tables tables with data, sha256 $sum)"
