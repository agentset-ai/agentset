#!/usr/bin/env bash
# Prints the sha256 of an OpenAPI document with its keys sorted, so a served
# spec (any key order or whitespace) can be compared with openapi/<region>.json.
#
#   scripts/openapi-hash.sh openapi/us.json
#   curl -fsS https://api.agentset.ai/openapi.json | scripts/openapi-hash.sh
set -euo pipefail

if command -v sha256sum >/dev/null 2>&1; then
  jq -S . "${1:--}" | sha256sum | cut -d' ' -f1
else
  jq -S . "${1:--}" | shasum -a 256 | cut -d' ' -f1
fi
