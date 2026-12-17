# Try Builtiz on your own machine

Make a draft and schedule two text posts to a local Bluesky simulator. You need no real social account, email service or hosted Builtiz account. Stopping the demo discards its database and simulated posts.

**Use an isolated development machine with inbound traffic blocked.** The API listens on all interfaces and demo mode permits requests to local addresses. Avoid shared hosts and public tunnels. Use invented text without links, test credentials and a private terminal. The API prints the first setup code there.

## 1. Get the source and build

Download the source archive for the revision you want from the repository, extract it into a new directory and open a terminal there. Start without any `.env` files. Use Bash, Node.js 22.22.0 or later in the 22 series, pnpm 10.28.0, curl and a local Docker engine with a Unix socket. If pnpm is missing, run `corepack enable` with Node 22 installed. The install, web fonts and PostgreSQL image may need internet access.

```bash
env -i HOME="$HOME" PATH="$PATH" bash -e <<'BUILD'
for tool in node pnpm docker curl; do type -P "$tool"; done
node -p 'process.version'
node -e 'const [major,minor]=process.versions.node.split("."); if (major !== "22" || Number(minor) < 22) process.exit(1)'
test "$(pnpm --version)" = 10.28.0
pnpm install --frozen-lockfile
pnpm --filter '@builtiz/api...' run build
pnpm --filter @builtiz/web exec next build --webpack
BUILD
```

Continue only if both builds finish successfully. The API build includes the worker. The Compose file defines only PostgreSQL. The next block uses its pinned image in a separate temporary container.

## 2. Start the demo

Run this from the repository root. It needs three free ports and picks a separate loopback port for PostgreSQL. Keep the terminal open. Never run the database tests against an installation you want to keep.

```bash
env -i HOME="$HOME" PATH="$PATH" bash -e <<'BUILTIZ'
set -o pipefail
umask 077
endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
case "$endpoint" in unix:///*) ;; *) echo 'Choose a local Docker context.' >&2; exit 1 ;; esac
export DOCKER_HOST="$endpoint"
node -e 'for (const port of [43000,43001,44010]) {
  require("node:net").createServer().on("error", () => {
    console.error("Cannot use port", port); process.exitCode = 1
  }).listen(port, "127.0.0.1", function () { this.close() })
}'
image=$(awk '$1 == "image:" && $2 ~ /^postgres:17@sha256:/ {print $2}' docker-compose.yml)
test -n "$image"
secret() { node -p "require('node:crypto').randomBytes(32).toString('hex')"; }
password=$(secret)
pg=$(POSTGRES_PASSWORD="$password" docker run --rm -d --tmpfs /var/lib/postgresql/data \
  -e POSTGRES_PASSWORD -p 127.0.0.1::5432 "$image")
echo "Disposable PostgreSQL container $pg"
children=()
stop_demo() {
  trap '' INT TERM HUP
  for pid in $(jobs -pr); do kill "$pid" 2>/dev/null || true; done
  for attempt in {1..85}; do
    [ -n "$(jobs -pr)" ] || break
    sleep 1
  done
  for pid in $(jobs -pr); do kill -KILL "$pid" 2>/dev/null || true; done
  wait || true
  docker stop --time 3 "$pg" >/dev/null
  if [ -n "$worker_log" ]; then unlink "$worker_log"; fi
}
trap stop_demo EXIT
trap 'exit 130' INT TERM HUP
worker_log=$(mktemp)
for attempt in {1..60}; do
  if docker exec "$pg" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  sleep 1
done
docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres
db_port=$(docker port "$pg" 5432/tcp | cut -d: -f2)
export BLUESKY_DEV_PORT=44010 BLUESKY_DEV_URL=http://127.0.0.1:44010
node apps/api/dist/dev-bluesky.js & children+=("$!")
export DATABASE_URL="postgresql://postgres:$password@127.0.0.1:$db_port/postgres"
export APP_URL=http://127.0.0.1:43001 SIGNUPS=first-person PORT=43000
BETTER_AUTH_SECRET=$(secret)
TOKEN_KEYS=$(node apps/api/dist/keygen.js)
export BETTER_AUTH_SECRET TOKEN_KEYS
pnpm db:migrate
node apps/api/dist/main.js & children+=("$!")
node apps/api/dist/worker.js >"$worker_log" & children+=("$!")
cd apps/web
unset DATABASE_URL BETTER_AUTH_SECRET TOKEN_KEYS PORT
export API_URL=http://127.0.0.1:43000
node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 43001 & children+=("$!")
echo "Demo process IDs: ${children[*]}"
check_processes() {
  for pid in "${children[@]}"; do
    kill -0 "$pid" 2>/dev/null || { echo 'A demo service stopped.' >&2; exit 1; }
  done
}
get() { curl -qfs --max-time 2 "$1"; }
for attempt in {1..60}; do
  check_processes
  if grep -qF '[worker] started:' "$worker_log" &&
     get "$BLUESKY_DEV_URL/xrpc/com.atproto.identity.resolveHandle?handle=demo.bsky.social" | grep -q '"did"' &&
     get "$API_URL/api/readyz" >/dev/null &&
     get "$APP_URL/api/sign-in-options" | grep -q '"set_up"'; then
    check_processes
    echo "Demo ready. Open $APP_URL/set-up"
    while sleep 1; do check_processes; done
    exit 0
  fi
  sleep 1
done
echo 'Startup timed out.' >&2
exit 1
BUILTIZ
```

## 3. Try the first post

1. Wait for **Demo ready**, the simulator’s demo credentials and the API setup code. Open [setup](http://127.0.0.1:43001/set-up) using `127.0.0.1` throughout. Enter the code, then finish within 15 minutes. Use an address such as `builder@example.test` and a new 10–128 character test password.
2. The form signs you in after creating the first account. Check [sign-in options](http://127.0.0.1:43001/api/sign-in-options) in another tab. The `signUps` value should now be `closed`.
3. Save a short draft, leave the editor and reopen it. Connect Bluesky using **only** the handle and password printed by the simulator.
4. Send one text example with Post now. Schedule another at least two minutes ahead. Check the app shows Posted for each after its time. This checks the status in Builtiz, without posting to a real network.

Press Ctrl+C and let the worker finish. Shutdown can take about 85 seconds. If the terminal disappears, check the printed process IDs and container ID on the same machine and local Docker context. Stop only remaining processes you have confirmed belong to this demo and run `docker stop <container-id>` for that disposable container if it still exists. To start fresh, repeat step 2.

## Before keeping any data

Use a persistent database and test restoring backups. Keep the authentication secret and token encryption keys stable and private. Protect the API from direct public access, use HTTPS for the web origin and supervise the API, web app and worker. Remove all simulator settings before configuring a real network. See [the configuration reference](../.env.example) and [network setup](../README.md#social-accounts). Real account access depends on the network and your application credentials.
