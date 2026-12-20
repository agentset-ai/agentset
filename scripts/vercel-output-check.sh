#!/usr/bin/env bash
# Checks the Vercel build output of the TanStack Start build of apps/web
# (NITRO_PRESET=vercel) and prints a summary for the PR body
# (docs/ops/deploy.md):
#
#   scripts/vercel-output-check.sh apps/web/.vercel/output <us|eu> [<function-region>]
#
# Checks: Build Output API v3; a single function (M-4) on nodejs24.x with
# maxDuration 300; its regions all EU regions (eu) or none of them (us), and
# exactly <function-region> when given. Run by preview-start.sh before every
# upload.
set -euo pipefail

usage() {
  echo "usage: $0 <output-dir> <us|eu> [<function-region>]" >&2
  exit 2
}

out="${1:-}"
region="${2:-}"
expected_region="${3:-}"
[ -n "$out" ] && [ -d "$out" ] || usage
case "$region" in
  us | eu) ;;
  *) usage ;;
esac
command -v jq >/dev/null || { echo "jq is required" >&2; exit 1; }

# packages/utils/src/region.ts EU_VERCEL_REGIONS
EU_VERCEL_REGIONS=" fra1 cdg1 arn1 dub1 "

failures=0
fail() {
  echo "FAIL $1"
  failures=$((failures + 1))
}

echo "Vercel output: $out ($region)"

config="$out/config.json"
if [ ! -f "$config" ]; then
  fail "no config.json"
else
  version="$(jq -r '.version' "$config")"
  echo "config.json: version $version, $(jq -r '.routes // [] | length' "$config") routes, framework $(jq -r '.framework // {} | "\(.name) \(.version)"' "$config")"
  [ "$version" = 3 ] || fail "config.json version $version, expected 3"
fi

# function directories (symlinked aliases are not functions of their own)
functions=()
if [ -d "$out/functions" ]; then
  while IFS= read -r dir; do functions+=("$dir"); done < <(find "$out/functions" -type d -name '*.func' | sort)
fi
aliases="$( { find "$out/functions" -type l -name '*.func' 2>/dev/null || true; } | wc -l | tr -d ' ')"
echo "functions: ${#functions[@]} (+ $aliases symlinked)"
[ "${#functions[@]}" = 1 ] || fail "${#functions[@]} functions, expected 1"

for dir in ${functions[@]+"${functions[@]}"}; do
  vc="$dir/.vc-config.json"
  name="${dir#"$out/functions/"}"
  if [ ! -f "$vc" ]; then
    fail "$name: no .vc-config.json"
    continue
  fi
  echo "$name: $(jq -c '{runtime, regions, maxDuration, handler, launcherType, supportsResponseStreaming}' "$vc")"

  runtime="$(jq -r '.runtime // empty' "$vc")"
  [ "$runtime" = nodejs24.x ] || fail "$name: runtime '$runtime', expected nodejs24.x"
  max_duration="$(jq -r '.maxDuration // empty' "$vc")"
  [ "$max_duration" = 300 ] || fail "$name: maxDuration '$max_duration', expected 300"

  regions="$(jq -r '.regions // [] | join(" ")' "$vc")"
  [ -n "$regions" ] || fail "$name: no regions (the project default would apply)"
  for fn_region in $regions; do
    if [ "$region" = eu ] && [[ "$EU_VERCEL_REGIONS" != *" $fn_region "* ]]; then
      fail "$name: region $fn_region is not an EU region"
    elif [ "$region" = us ] && [[ "$EU_VERCEL_REGIONS" == *" $fn_region "* ]]; then
      fail "$name: region $fn_region is an EU region"
    fi
  done
  if [ -n "$expected_region" ] && [ "$regions" != "$expected_region" ]; then
    fail "$name: regions '$regions', expected exactly $expected_region"
  fi
done

if [ "$failures" -gt 0 ]; then
  echo "$failures check(s) failed"
  exit 1
fi
echo "Vercel output OK"
