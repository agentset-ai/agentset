#!/usr/bin/env bash
# Preview deployment of the TanStack Start build of apps/web (L3-04) to a
# region's existing Vercel project, beside its Next deployments: pull the
# project's Preview env, build here with the Nitro vercel preset, check the
# output, upload it prebuilt, smoke-test the preview. Never a production
# deployment. Run by hand, never in CI.
#
#   scripts/preview-start.sh <us|eu>
#
# Needs VERCEL_ORG_ID (the team), VERCEL_PROJECT_ID_US / VERCEL_PROJECT_ID_EU
# (the region's project) and a logged-in Vercel CLI (`vercel login`, or
# VERCEL_TOKEN). The build sees only the pulled Preview env, the system
# variables Vercel sets in its own builds (set explicitly below; `vercel pull`
# does not write them) and FUNCTION_REGIONS when set here: no .env file,
# nothing else from this shell.
#
# The function must run where the project's production functions run, next to
# the region's database: the script reads that region from the x-vercel-id of
# the production API host's /api/health (PRODUCTION_URL overrides the host)
# and stops before the upload when the build targets another region. Then
# rerun with FUNCTION_REGIONS=<that region>, and set it on the project (or
# change DEFAULT_FUNCTION_REGIONS in apps/web/start-build.ts) before the
# Start switch.
#
# Prints the output summary (scripts/vercel-output-check.sh), the preview URL
# and the smoke test of it (scripts/smoke.sh without the login check: no pages
# on Start yet; with --api-not-found while the namespace list is not cut over
# to oRPC in apps/web/test/contract/cutover.json; VERCEL_AUTOMATION_BYPASS_SECRET
# for a protected preview): all of it goes in the PR body.
set -euo pipefail

VERCEL_CLI="vercel@69.5.1"

usage() {
  echo "usage: $0 <us|eu>" >&2
  exit 2
}

region="${1:-}"
case "$region" in
  us)
    project_id="${VERCEL_PROJECT_ID_US:-}"
    production_url="${PRODUCTION_URL:-https://api.agentset.ai}"
    ;;
  eu)
    project_id="${VERCEL_PROJECT_ID_EU:-}"
    production_url="${PRODUCTION_URL:-https://api.eu.agentset.ai}"
    ;;
  *) usage ;;
esac
if [ -z "${VERCEL_ORG_ID:-}" ] || [ -z "$project_id" ]; then
  echo "set VERCEL_ORG_ID and VERCEL_PROJECT_ID_$(echo "$region" | tr '[:lower:]' '[:upper:]')" >&2
  exit 2
fi
for tool in curl jq; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done

root="$(cd "$(dirname "$0")/.." && pwd)"
web="$root/apps/web"
# the projects build apps/web (Root Directory), so the CLI runs from the
# repository root, where `vercel build` would leave .vercel/output
env_file="$root/.vercel/.env.preview.local"
trap 'rm -f "$env_file" "$env_file.bak"' EXIT

# GET /api/v1/namespace without a key: the 401 of the API key check once the
# REST handler serves the namespace list (its cutover.json row, as
# e2e/start/scaffold.spec.ts reads it), else the JSON 404 of unmatched paths
cutover="$web/test/contract/cutover.json"
case "$(jq -r '.listNamespaces // empty' "$cutover")" in
  orpc) api_not_found="" ;;
  legacy) api_not_found="--api-not-found" ;;
  *)
    echo "no listNamespaces row in $cutover" >&2
    exit 1
    ;;
esac

vercel() {
  (
    cd "$root"
    VERCEL_ORG_ID="$VERCEL_ORG_ID" VERCEL_PROJECT_ID="$project_id" \
      bunx "$VERCEL_CLI" "$@" ${VERCEL_TOKEN:+--token "$VERCEL_TOKEN"}
  )
}

# x-vercel-id: <edge>::[<hops>::]<function region>::<request id>
production_region="$(
  { curl -sS --max-time 30 -o /dev/null -D - "$production_url/api/health" || true; } |
    { grep -i '^x-vercel-id:' || true; } | tail -1 | cut -d: -f2- | tr -d '\r ' |
    awk -F'::' 'NF >= 3 { print $(NF - 1) }'
)"
if [ -z "$production_region" ]; then
  echo "no function region in the x-vercel-id of $production_url/api/health" >&2
  exit 1
fi
echo "Production functions ($production_url): $production_region"

vercel pull --yes --environment=preview

# Sensitive variables cannot be pulled (`vercel pull` writes "[SENSITIVE]").
# The build reads them only for env validation, so it gets a random stand-in
# per variable; the deployed function gets the project's real values.
sensitive="$(sed -n 's/^\([A-Z0-9_]*\)="\[SENSITIVE\]"$/\1/p' "$env_file")"
for name in $sensitive; do
  sed -i.bak "s/^$name=\"\[SENSITIVE\]\"\$/$name=\"$(openssl rand -hex 32)\"/" "$env_file"
done
rm -f "$env_file.bak"
[ -z "$sensitive" ] || echo "Build-only stand-ins for sensitive variables: ${sensitive//$'\n'/ }"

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
    ${FUNCTION_REGIONS:+FUNCTION_REGIONS="$FUNCTION_REGIONS"} \
    bun --env-file="$env_file" x vite build
)

if ! "$root/scripts/vercel-output-check.sh" "$web/.vercel/output" "$region" "$production_region"; then
  echo "not uploaded; if only the region differs, rerun with FUNCTION_REGIONS=$production_region" >&2
  exit 1
fi
cp -R "$web/.vercel/output" "$root/.vercel/output"

# progress goes to stderr; stdout is the deployment URL, or (non-interactive
# CLI) a JSON summary with it in .deployment.url
deployed="$(vercel deploy --prebuilt --yes)"
url="$(jq -r '.deployment.url // empty' <<<"$deployed" 2>/dev/null || true)"
[ -n "$url" ] || url="$(tail -1 <<<"$deployed" | tr -d '[:space:]')"
[[ "$url" =~ ^https://[^/]+$ ]] || { echo "no deployment URL in the CLI output" >&2; exit 1; }
echo "Preview: $url"

"$root/scripts/smoke.sh" "$url" --region "$region" --no-login --function-region "$production_region" \
  ${api_not_found:+"$api_not_found"}
