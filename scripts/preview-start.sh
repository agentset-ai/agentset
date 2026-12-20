#!/usr/bin/env bash
# Preview deployment of the TanStack Start build of apps/web (L3-04) to a
# region's existing Vercel project, beside its Next deployments: pull the
# project's Preview env, build here with the Nitro vercel preset, upload the
# prebuilt output. Never a production deployment. Run by hand, never in CI.
#
#   scripts/preview-start.sh <us|eu>
#
# Needs VERCEL_ORG_ID (the team), VERCEL_PROJECT_ID_US / VERCEL_PROJECT_ID_EU
# (the region's project) and a logged-in Vercel CLI (`vercel login`, or
# VERCEL_TOKEN). The build sees only the pulled Preview env plus the system
# variables Vercel sets in its own builds (set explicitly below; `vercel pull`
# does not write them): no .env file, nothing from this shell.
set -euo pipefail

VERCEL_CLI="vercel@69.5.1"

usage() {
  echo "usage: $0 <us|eu>" >&2
  exit 2
}

region="${1:-}"
case "$region" in
  us) project_id="${VERCEL_PROJECT_ID_US:-}" ;;
  eu) project_id="${VERCEL_PROJECT_ID_EU:-}" ;;
  *) usage ;;
esac
if [ -z "${VERCEL_ORG_ID:-}" ] || [ -z "$project_id" ]; then
  echo "set VERCEL_ORG_ID and VERCEL_PROJECT_ID_$(echo "$region" | tr '[:lower:]' '[:upper:]')" >&2
  exit 2
fi

root="$(cd "$(dirname "$0")/.." && pwd)"
web="$root/apps/web"
# the projects build apps/web (Root Directory), so the CLI runs from the
# repository root, where `vercel build` would leave .vercel/output
env_file="$root/.vercel/.env.preview.local"
trap 'rm -f "$env_file"' EXIT

vercel() {
  (
    cd "$root"
    VERCEL_ORG_ID="$VERCEL_ORG_ID" VERCEL_PROJECT_ID="$project_id" \
      bunx "$VERCEL_CLI" "$@" ${VERCEL_TOKEN:+--token "$VERCEL_TOKEN"}
  )
}

vercel pull --yes --environment=preview

pulled_region="$(sed -n 's/^NEXT_PUBLIC_DEPLOYMENT_REGION="\{0,1\}\([a-z]*\)"\{0,1\}$/\1/p' "$env_file")"
if [ "${pulled_region:-us}" != "$region" ]; then
  echo "the project's Preview env is region ${pulled_region:-us}, not $region" >&2
  exit 1
fi

rm -rf "$web/.vercel/output" "$root/.vercel/output"
(
  cd "$web"
  env -i PATH="$PATH" HOME="$HOME" \
    VERCEL=1 VERCEL_ENV=preview NITRO_PRESET=vercel \
    bun --env-file="$env_file" x vite build
)
cp -R "$web/.vercel/output" "$root/.vercel/output"

vercel deploy --prebuilt --yes
