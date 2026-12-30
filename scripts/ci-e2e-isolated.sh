#!/usr/bin/env bash
set -euo pipefail

# The test database has no external interface or published port. Join only its network namespace so the
# database, app and fixtures share loopback. No changes to the runner's own network are needed.
[[ "$CONTAINER_ID" =~ ^[0-9a-f]{64}$ ]] || { echo "Missing isolated Postgres container." >&2; exit 1; }
mode=$(docker inspect --format '{{.HostConfig.NetworkMode}}' "$CONTAINER_ID")
pid=$(docker inspect --format '{{.State.Pid}}' "$CONTAINER_ID")
[[ "$mode" == none && "$pid" =~ ^[1-9][0-9]*$ ]] || { echo "Postgres has no verified isolated network." >&2; exit 1; }

# Verify the actual namespace immediately before dropping privileges and starting the suite. Do not
# continue if another network is attached. The test user cannot attach one or gain capabilities.
mkdir -p "$RUNNER_TEMP/builtiz-billing-home"
host_network=$(readlink /proc/self/ns/net)
# A private PID namespace makes teardown cover every descendant, including reparented
# Chromium processes. When its PID 1 exits the kernel terminates the remaining processes.
# If the supervising unshare process is killed, --kill-child terminates that PID 1.
exec sudo nsenter --target "$pid" --net -- unshare --pid --fork --kill-child=SIGKILL --mount-proc -- bash -euo pipefail -c '
  [[ "$(readlink /proc/self/ns/net)" != "$6" ]] || { echo "Test network is the runner network." >&2; exit 1; }
  interfaces=$(ip -o link show | cut -d: -f2 | tr -d " ")
  [[ "$interfaces" == lo ]] || { echo "Unexpected test network interface." >&2; exit 1; }
  ip -o -4 addr show dev lo | grep -q "inet 127.0.0.1/8 " || { echo "Test loopback is unavailable." >&2; exit 1; }
  if ip -4 route get 192.0.2.1 >/dev/null 2>&1 || ip -6 route get 2001:db8::1 >/dev/null 2>&1; then
    echo "Unexpected external test route." >&2
    exit 1
  fi
  exec setpriv --reuid="$1" --regid="$2" --clear-groups --no-new-privs \
    --bounding-set=-all --inh-caps=-all --ambient-caps=-all --pdeathsig=KILL \
    env -i PATH="$3" HOME="$4" CI=true E2E_SKIP_BUILD=1 \
    E2E_POSTGRES_URL=postgresql://postgres@127.0.0.1:5432 \
    PLAYWRIGHT_BROWSERS_PATH="$5" pnpm --filter @builtiz/e2e run e2e --project=billing
' bash "$(id -u)" "$(id -g)" "$PATH" "$RUNNER_TEMP/builtiz-billing-home" "$RUNNER_TEMP/builtiz-chromium" "$host_network"
