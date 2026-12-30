#!/usr/bin/env bash
set -euo pipefail

# Either registry can throttle a hosted runner. Only retry the download, using the same bytes.
[[ "${PG_PRIMARY##*@}" == "${PG_MIRROR##*@}" && "${PG_PRIMARY##*@}" =~ ^sha256:[0-9a-f]{64}$ ]] || {
  echo "The two Postgres images must have the same pinned digest." >&2
  exit 1
}
image="$PG_PRIMARY"
if ! timeout 90 docker pull --quiet "$image"; then
  echo "Trying the same Postgres image from Docker Hub." >&2
  image="$PG_MIRROR"
  timeout 90 docker pull --quiet "$image"
fi

network=(--publish 127.0.0.1:5432:5432)
case "${POSTGRES_ISOLATED:-false}" in
  true) network=(--network none) ;;
  false) ;;
  *) echo "Invalid Postgres isolation setting." >&2; exit 1 ;;
esac
# Own the container by a unique name before the launch returns its ID. Until the output
# is written, this step is responsible for removing it on interruption or failure.
name="builtiz-pg-$$-$RANDOM-$RANDOM"
id=
handed_off=false
cleanup() {
  if [[ "$handed_off" != true ]]; then
    docker rm -f "${id:-$name}" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
id=$(docker run --pull=never --detach --rm --name "$name" "${network[@]}" \
  --env POSTGRES_HOST_AUTH_METHOD=trust --env "POSTGRES_DB=$POSTGRES_DB" "$image")

# The temporary server used for initialization accepts socket connections before TCP is ready.
for ((attempt = 1; attempt <= 50; attempt++)); do
  if docker exec "$id" psql -h 127.0.0.1 -U postgres -d "$POSTGRES_DB" -c 'SELECT 1' >/dev/null 2>&1; then
    echo "id=$id" >> "$GITHUB_OUTPUT"
    handed_off=true
    exit 0
  fi
  sleep 1
done
echo "Postgres did not accept the test query within 50 attempts." >&2
exit 1
