#!/usr/bin/env sh
# Per-slot local test services, so concurrent worktrees never share containers,
# ports or template databases.
#
#   source tooling/test-utils/scripts/wt-env.sh a   # or b, c
#
# Slot a: PG 55132, Redis 56179, SRH 57180, app/e2e 3100
# Slot b: PG 55232, Redis 56279, SRH 57280, app/e2e 3200
# Slot c: PG 55332, Redis 56379, SRH 57380, app/e2e 3300

_wt_slot="${1:-${AGENTSET_TEST_SLOT:-a}}"

case "$_wt_slot" in
  a) _wt_offset=0 ;;
  b) _wt_offset=100 ;;
  c) _wt_offset=200 ;;
  *)
    echo "wt-env.sh: unknown slot '$_wt_slot' (expected a, b or c)" >&2
    return 1 2>/dev/null || exit 1
    ;;
esac

export AGENTSET_TEST_SLOT="$_wt_slot"
export COMPOSE_PROJECT_NAME="agentset-$_wt_slot"
export PG_PORT=$((55132 + _wt_offset))
export REDIS_PORT=$((56179 + _wt_offset))
export SRH_PORT=$((57180 + _wt_offset))
export E2E_PORT=$((3100 + _wt_offset))
export TEST_TEMPLATE_DB="agentset_template_$_wt_slot"

unset _wt_slot _wt_offset

echo "test slot $AGENTSET_TEST_SLOT: project=$COMPOSE_PROJECT_NAME pg=$PG_PORT redis=$REDIS_PORT srh=$SRH_PORT e2e=$E2E_PORT template=$TEST_TEMPLATE_DB"
