#!/usr/bin/env bash
# TLS verify-full of the us/eu migrate path (scripts/guard.ts, status.ts,
# migrate.ts) on Linux with the bun version deploy.yml runs, against local
# Postgres containers that answer to Supabase pooler names (test/tls/probe.ts
# lists the checks). Local only, needs docker; nothing leaves the machine:
# the containers share an --internal network (no route out), so those names
# can only reach them.
#
#   packages/db/test/tls/run.sh
#
# Certificates: a throwaway root CA → intermediate CA → server certificate
# (the shape of Supabase's chain), made in the bun container and deleted on
# exit.
set -euo pipefail

root="$(cd "$(dirname "$0")/../../../.." && pwd)"
bun_version="$(sed -nE 's/.*"packageManager": "bun@([0-9.]+)".*/\1/p' "$root/package.json")"
bun_image="oven/bun:${bun_version:?packageManager bun@<version> not found in package.json}"
pg_image="postgres:17-alpine"
name="agentset-tls-check-$$"
password="tls-probe-7f3a" # same as probe.ts

work="$(mktemp -d)"
cleanup() {
  docker rm -f "$name-tls" "$name-plain" >/dev/null 2>&1 || true
  docker network rm "$name" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

echo "certificates (root → intermediate → server)"
docker run --rm -v "$work:/certs" -w /certs --entrypoint sh "$bun_image" -c '
  set -e
  openssl req -x509 -new -nodes -newkey rsa:2048 -days 2 -subj "/CN=agentset test root" \
    -keyout root.key -out root.crt \
    -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
  openssl req -new -nodes -newkey rsa:2048 -subj "/CN=agentset test intermediate" \
    -keyout int.key -out int.csr 2>/dev/null
  printf "basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\n" > int.ext
  openssl x509 -req -in int.csr -CA root.crt -CAkey root.key -CAcreateserial -days 2 \
    -extfile int.ext -out int.crt 2>/dev/null
  openssl req -new -nodes -newkey rsa:2048 -subj "/CN=aws-0-eu-central-1.pooler.supabase.com" \
    -keyout server.key -out server.csr 2>/dev/null
  printf "subjectAltName=DNS:aws-0-eu-central-1.pooler.supabase.com,DNS:aws-0-us-east-1.pooler.supabase.com\nextendedKeyUsage=serverAuth\nbasicConstraints=CA:FALSE\n" > server.ext
  openssl x509 -req -in server.csr -CA int.crt -CAkey int.key -CAcreateserial -days 2 \
    -extfile server.ext -out server.crt 2>/dev/null
  cat server.crt int.crt > server-chain.crt
  chmod 644 ./*.crt ./*.key
'

docker network create --internal "$name" >/dev/null

echo "postgres with TLS (server chain) and without"
docker run -d --name "$name-tls" --network "$name" \
  --network-alias aws-0-eu-central-1.pooler.supabase.com \
  --network-alias aws-0-us-east-1.pooler.supabase.com \
  --network-alias aws-0-eu-west-1.pooler.supabase.com \
  -v "$work:/certs:ro" -e POSTGRES_PASSWORD="$password" \
  --entrypoint sh "$pg_image" -c '
    install -o postgres -m 600 /certs/server.key /tmp/server.key
    install -o postgres -m 644 /certs/server-chain.crt /tmp/server.crt
    exec docker-entrypoint.sh postgres -c ssl=on \
      -c ssl_cert_file=/tmp/server.crt -c ssl_key_file=/tmp/server.key' >/dev/null
docker run -d --name "$name-plain" --network "$name" \
  --network-alias aws-0-eu-north-1.pooler.supabase.com \
  -e POSTGRES_PASSWORD="$password" "$pg_image" >/dev/null

for container in "$name-tls" "$name-plain"; do
  for _ in $(seq 1 60); do
    # the entrypoint restarts the server once after init: wait for the final one
    if docker exec "$container" pg_isready -U postgres -h 127.0.0.1 >/dev/null 2>&1 &&
      docker logs "$container" 2>&1 | grep -q "PostgreSQL init process complete"; then
      break
    fi
    sleep 1
  done
done
sleep 1

echo "probe ($bun_image)"
docker run --rm --network "$name" \
  -v "$root:/repo:ro" -v "$work:/certs:ro" -w /repo/packages/db \
  -e BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 -e CI=true \
  "$bun_image" bun test/tls/probe.ts
