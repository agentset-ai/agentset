#!/usr/bin/env sh
# Per-slot local test services, so concurrent worktrees never share containers,
# ports or template databases.
#
#   source tooling/test-utils/scripts/wt-env.sh a   # or b, c
#
# Slot a: PG 25132, Redis 26179, SRH 27180, app/e2e 3100
# Slot b: PG 25232, Redis 26279, SRH 27280, app/e2e 3200
# Slot c: PG 25332, Redis 26379, SRH 27380, app/e2e 3300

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
export PG_PORT=$((25132 + _wt_offset))
export REDIS_PORT=$((26179 + _wt_offset))
export SRH_PORT=$((27180 + _wt_offset))
export E2E_PORT=$((3100 + _wt_offset))
export TEST_TEMPLATE_DB="agentset_template_$_wt_slot"

unset _wt_slot _wt_offset

echo "test slot $AGENTSET_TEST_SLOT: project=$COMPOSE_PROJECT_NAME pg=$PG_PORT redis=$REDIS_PORT srh=$SRH_PORT e2e=$E2E_PORT template=$TEST_TEMPLATE_DB"
