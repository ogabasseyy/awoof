#!/bin/sh
# Run on the Docker host under the deployment user. See merchant-cleanup.cron.
set -eu
umask 077
dir=${AWOOF_JOB_DIR:-"$HOME/.local/state/awoof-merchant-cleanup"}
mkdir -p "$dir"
marker="$dir/last-success"
fail() {
  touch "$dir/failed"
  echo 'Awoof merchant cleanup failed. Check the backend and database before reopening checkout.' >&2
  exit 1
}
case "${1:-}" in
  run)
    # Host-level flock in cron prevents overlapping invocations.
    # The cron watchdog sends TERM even when a previous success is fresh.
    trap 'fail' TERM
    result=$(docker exec -u nodejs awoof-backend node dist/scripts/cleanup-benefit-authorizations.js 2>/dev/null) || fail
    summary=$(printf '%s\n' "$result" | grep -E '^benefit authorization cleanup complete: restored=[0-9]+ deleted=[0-9]+ sessions=[0-9]+$') || fail
    printf '%s\n' "$summary" > "$marker.$$"
    mv "$marker.$$" "$marker"
    if [ -f "$dir/failed" ]; then unlink "$dir/failed"; fi
    ;;
  check)
    if [ -f "$dir/failed" ] || [ ! -f "$marker" ] || [ -z "$(find "$marker" -type f -mmin -10 -print)" ]; then
      echo 'Awoof merchant cleanup is missing, failed or more than ten minutes old.' >&2
      exit 1
    fi
    ;;
  *) echo 'Usage: merchant-cleanup.sh run|check' >&2; exit 2 ;;
esac
