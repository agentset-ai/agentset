#!/usr/bin/env bash
# Keyless smoke test of a deployed app (docs/ops/deploy.md). Run by hand after
# live-affecting merges, on US and EU:
#
#   scripts/smoke.sh https://api.agentset.ai
#   scripts/smoke.sh https://api.eu.agentset.ai
#   scripts/smoke.sh https://<deployment>.vercel.app --region eu
#
# Options: --region us|eu (default: eu when the host has an "eu" label, else
# us), --app-url <url> (login page check; default: the base URL itself,
# eu.<domain> for api.eu.<domain>, app.<domain> for api.<domain>), --no-login
# (skip the login page check: the Start build has no pages yet),
# --function-region <id> (the health check must run in that Vercel region),
# --api-not-found (the namespace checks expect the JSON 404 not_found envelope
# of unmatched API paths (M-1) instead of the 401: a Start build whose REST
# handler does not serve the namespace list yet, see preview-start.sh).
#
# Checks: /api/health healthy, in the right region; /openapi.json equals
# openapi/<region>.json (canonical jq -S hash; OPENAPI_DIR overrides the
# folder); /v1/namespace (API host) and /api/v1/namespace without a key ->
# 401 error envelope (404 with --api-not-found) with Content-Type exactly
# application/json; app login page 200. Sends x-vercel-protection-bypass when
# VERCEL_AUTOMATION_BYPASS_SECRET is set (protected deployment/preview URLs).
# Prints no response bodies.
set -euo pipefail

usage() {
  echo "usage: $0 <base-url> [--region us|eu] [--app-url <url>] [--no-login] [--function-region <id>] [--api-not-found]" >&2
  exit 2
}

root="$(cd "$(dirname "$0")/.." && pwd)"
base="${1:-}"
[[ "$base" =~ ^https?://[^/]+$ ]] || usage
shift

region=""
app_url=""
login=true
function_region=""
api_not_found=false
while [ $# -gt 0 ]; do
  case "$1" in
    --region)
      [ $# -ge 2 ] || usage
      region="$2"
      shift 2
      ;;
    --app-url)
      [ $# -ge 2 ] || usage
      app_url="${2%/}"
      shift 2
      ;;
    --no-login)
      login=false
      shift
      ;;
    --function-region)
      [ $# -ge 2 ] || usage
      function_region="$2"
      shift 2
      ;;
    --api-not-found)
      api_not_found=true
      shift
      ;;
    *) usage ;;
  esac
done

for tool in curl jq; do
  command -v "$tool" >/dev/null || { echo "$tool is required" >&2; exit 1; }
done

host="${base#*://}"
host="${host%%:*}"
if [ -z "$region" ]; then
  if [[ "$host" =~ (^|[.-])eu([.-]|$) ]]; then region=eu; else region=us; fi
fi
case "$region" in
  us) other=eu ;;
  eu) other=us ;;
  *) usage ;;
esac

is_api_host=false
if [[ "$host" == api.* || "$host" == api-* ]]; then is_api_host=true; fi
if [ -z "$app_url" ]; then
  if ! $is_api_host; then
    app_url="$base"
  elif [[ "$host" == api.eu.* ]]; then
    app_url="${base/:\/\/api.eu./://eu.}"
  elif [[ "$host" == api.* ]]; then
    app_url="${base/:\/\/api./://app.}"
  fi
fi

# packages/utils/src/region.ts EU_VERCEL_REGIONS
EU_VERCEL_REGIONS=" fra1 cdg1 arn1 dub1 "

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
: >"$work/headers.txt"
if [ -n "${VERCEL_AUTOMATION_BYPASS_SECRET:-}" ]; then
  printf 'x-vercel-protection-bypass: %s\n' "$VERCEL_AUTOMATION_BYPASS_SECRET" >"$work/headers.txt"
fi

failures=0
pass() { echo "PASS $1"; }
fail() {
  echo "FAIL $1: $2"
  failures=$((failures + 1))
}
skip() { echo "SKIP $1: $2"; }

# fetch <url>: sets $status; body in $work/body, headers in $work/head
fetch() {
  status="$(curl -sS --max-time 30 -H @"$work/headers.txt" \
    -o "$work/body" -D "$work/head" -w '%{http_code}' "$1" 2>/dev/null)" || status="000"
}
header() {
  { grep -i "^$1:" "$work/head" 2>/dev/null || true; } | tail -1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'
}

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum | cut -d' ' -f1; else shasum -a 256 | cut -d' ' -f1; fi
}

echo "Smoke: $base (region $region)"

# 1. health + region
fetch "$base/api/health"
if [ "$status" != 200 ]; then
  fail health "status $status"
elif [ "$(jq -r '.status? // empty' "$work/body" 2>/dev/null)" != healthy ]; then
  fail health "status field is not healthy"
elif jq -e 'has("regionMismatch")' "$work/body" >/dev/null 2>&1; then
  fail health "function runs outside the EU Vercel regions"
else
  # x-vercel-id: <edge>::[<hops>::]<function region>::<request id>
  fn_region="$(header x-vercel-id | awk -F'::' 'NF >= 3 { print $(NF - 1) }')"
  if [ -z "$fn_region" ] && [ -n "$function_region" ]; then
    fail health "function region unknown, expected $function_region"
  elif [ -z "$fn_region" ]; then
    pass "health (function region unknown)"
  elif [ -n "$function_region" ] && [ "$fn_region" != "$function_region" ]; then
    fail health "function region $fn_region, expected $function_region"
  elif [ "$region" = eu ] && [[ "$EU_VERCEL_REGIONS" != *" $fn_region "* ]]; then
    fail health "function region $fn_region is not an EU region"
  elif [ "$region" = us ] && [[ "$EU_VERCEL_REGIONS" == *" $fn_region "* ]]; then
    fail health "function region $fn_region is an EU region"
  else
    pass "health (function region $fn_region)"
  fi
fi

# 2. OpenAPI spec equals the committed one for this region
spec_dir="${OPENAPI_DIR:-$root/openapi}"
fetch "$base/openapi.json"
if [ "$status" != 200 ]; then
  fail openapi "status $status"
elif ! served="$(jq -S . "$work/body" 2>/dev/null | sha256)"; then
  fail openapi "response is not JSON"
elif [ ! -f "$spec_dir/$region.json" ]; then
  skip openapi "$spec_dir/$region.json not found"
elif [ "$served" = "$(jq -S . "$spec_dir/$region.json" | sha256)" ]; then
  pass "openapi (matches $region.json)"
elif [ -f "$spec_dir/$other.json" ] && [ "$served" = "$(jq -S . "$spec_dir/$other.json" | sha256)" ]; then
  fail openapi "serves the $other spec"
else
  fail openapi "differs from $region.json (deployed commit differs, or spec drift)"
fi

# 3. public API without a key -> 401 error envelope, exact content type;
# --api-not-found: the M-1 404 (packages/api/src/orpc/legacy/errors.ts
# notFoundResponse)
if $api_not_found; then
  check="not found"
  want_status=404
  want_code=not_found
  want_message="The requested endpoint does not exist."
else
  check=unauthorized
  want_status=401
  want_code=unauthorized
  want_message=""
fi
paths="/api/v1/namespace"
if $is_api_host; then paths="/v1/namespace $paths"; fi
for path in $paths; do
  fetch "$base$path"
  content_type="$(header content-type)"
  if [ "$status" != "$want_status" ]; then
    fail "$check $path" "status $status"
  elif [ "$content_type" != "application/json" ]; then
    fail "$check $path" "content-type '$content_type'"
  elif ! jq -e --arg code "$want_code" --arg message "$want_message" \
    '.success == false and .error.code == $code and (.error.doc_url | type == "string")
      and ($message == "" or .error.message == $message)' "$work/body" >/dev/null 2>&1; then
    fail "$check $path" "not the error envelope"
  else
    pass "$check $path"
  fi
done

# 4. app login page
if ! $login; then
  skip login "--no-login"
elif [ -z "$app_url" ]; then
  skip login "no app URL (pass --app-url)"
else
  fetch "$app_url/login"
  if [ "$status" = 200 ]; then pass "login ($app_url)"; else fail "login ($app_url)" "status $status"; fi
fi

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "All checks passed"
