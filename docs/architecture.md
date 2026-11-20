# Architecture

As of 19 Nov 2026. The decision and costs are in the Decision Register and Blueprint section 3; this file describes the code.

## Pieces

| Piece | Where | What it does |
|---|---|---|
| Web app | `apps/web` (Next.js) | What users see. Hosted on Vercel. Placeholder page today. |
| API | `apps/api/src/main.ts` (NestJS) | HTTP API under `/api`. Creates posts and schedules them. |
| Worker | `apps/api/src/worker.ts` | Same code and image as the API, different command. Takes due jobs and publishes. |
| Migrations | `apps/api/src/migrate.ts` | Applies `packages/db/migrations`. Runs before each API deploy. |
| Database | `packages/db` (Drizzle, Postgres) | Schema, client, migrations. |
| Queue | `packages/queue` (pg-boss) | The only place that touches pg-boss. Jobs live in Postgres; there is no Redis. |

## How a post goes out

The queue part of the v1 publishing pipeline, on the `posts` table (one network per post). States, outcomes, settings and the reasons: `docs/publishing-core.md`.

1. `POST /api/posts {text, publishAt}` inserts a row with status `scheduled` and sends a job that starts at `publishAt`, both in one transaction (`inTransaction` in `packages/db`; the queue writes its job on the same connection). A post is never saved without its job. Jobs carry only the post ID and are keyed by account, so one account has one post going at a time.
2. The worker (`worker.ts`) runs up to `PUBLISH_CONCURRENCY` posts at once (default 10), polling every second.
3. `claimPost` (`publisher.ts`), one transaction: the post moves to `publishing` only if it is still `scheduled`, due by the database clock, past its `not_before` time, and `PUBLISHING_PAUSED` is not set; an attempt row is written in phase `preparing`. A duplicate job or a second worker finds nothing to claim.
4. `sendClaimed` arms the attempt (`preparing` to `sending`, refused if the sweeper abandoned it), calls the network once through the shared HTTP client (`http-client.ts`, 20-second timeout), logs the outcome, and records it with the post's new state in one transaction, retrying the write for up to 9 minutes.
5. Outcomes: confirmed is `posted`; provably not sent (the connection never opened) goes back to `scheduled` with a back-off and a fresh job; a definite refusal (4xx) is `failed`; anything unclear (timeout after connecting, reset, 5xx, 429) is `unconfirmed` with a check job.
6. `checkPost` reads the network by post ID: found is `posted`, absent is `failed`; a read error throws and the queue retries it with growing waits.
7. `sweep` (`sweeper.ts`, every 5 minutes, one run at a time): a claim that never armed within 10 minutes goes back to `scheduled`; a send with no outcome after 10 minutes becomes `unconfirmed`; a `scheduled` post more than 10 minutes late gets a fresh job; an `unconfirmed` post with no check in the last hour gets one.

Only fake networks exist today: `fake-network.ts` in the same process (tests, scripted outcomes), and `http-fake-network.ts`, which calls the load test's fake network server over HTTP when `FAKE_NETWORK_URL` is set.

## Queue

`packages/queue` is the only place that imports pg-boss.

| Queue | Settings |
|---|---|
| `publish-post` | `singleton` per account; a run that throws or is lost runs again up to 3 times, 5, 10 and 20 s later (the claim makes a repeat harmless); 90 s heartbeat refreshed every 15 s, 5-minute hard limit through `job.signal` |
| `check-post` | Retries with growing waits up to an hour apart, about 6 hours in all |
| `sweep` | Every 5 minutes, one at a time |

`migrate.js` runs the Drizzle migrations and `installQueue` (pg-boss's tables, the queues and the sweep schedule). The API's queue client only sends; the worker's supervises, with 15-second supervise and monitor intervals, and stops gracefully within 80 seconds.

On the host the API's pre-deploy step runs `migrate.js`, while the worker starts on its own. The worker waits (`startup.ts`) until every migration it ships is applied and the queue is installed, checking every 5 seconds for up to 15 minutes, so new worker code never runs against older tables. A database it cannot reach is not waited out: the host restarts the worker. While it waits it writes no heartbeat, so `/api/status` reports that posting has stopped.

## Connections

| Service | Pool | Name in `pg_stat_activity` |
|---|---|---|
| API | Drizzle, 5 | `builtiz-api` |
| API queue | pg-boss, 4 | `builtiz-api-queue` |
| Worker | Drizzle, `PUBLISH_CONCURRENCY` + 2 (12) | `builtiz-worker` |
| Worker queue | pg-boss, 4 | `builtiz-worker-queue` |
| Migrations | 1, over `DIRECT_DATABASE_URL` when set | `builtiz-migrate` for the queue install |

Every pool listens for its error event: a connection the database drops is logged and replaced, never a crash. On the hosted copy the worker and migrations use Supabase's direct host over its IPv4 add-on, and the API Supabase's dedicated pooler in transaction mode (PgBouncer on the database's own machine, port 6543, reached over the same add-on), as Supabase advises once the add-on is on (decided 19 Nov; the dedicated pooler chosen 20 Nov).

Time limits: every pool gives up waiting for a connection after 10 seconds (the API after 2) and for a reply after 15 (the API 12, pg-boss 60), and a connection whose statement timed out is destroyed, never reused. Inside `inTransaction`, the database itself stops a statement after 10 seconds and a lock wait after 5 (`SET LOCAL`, so it also works through a transaction pooler). Migrations have no statement limit. Pools turn on TCP keep-alive.

TLS: when `DATABASE_CA_FILE` names a certificate file (the hosted copy, with Supabase's certificate), every pool, pg-boss's included, connects over TLS and checks the server against that certificate and the usual public roots; TLS options written into a connection string are ignored, so they cannot weaken the check. Unset (local, CI, self-host), the connection string is used as given. `connectionSettings` in `packages/db` holds the rule. The image carries Supabase's root certificate as `certs/supabase-ca.crt` (Supabase Root 2021 CA, the same for every Supabase project, valid until April 2031), and `render.yaml` points `DATABASE_CA_FILE` at it for the API, its migrations and the worker.

## Status check

`GET /api/status` says whether posting is working, by the database clock. It answers 503 with plain sentences when the worker's heartbeat is over 2 minutes old (the worker writes one every 30 seconds to `job_runs`), when a scheduled post has waited more than 10 minutes past its time (back-off waits are not counted), or when the sweeper has not run for 10 minutes. It also reports how many posts are being posted and how many are being checked. It is open like the other health paths, for an uptime check and a container health check. `status.ts` holds the rules, `job-runs.ts` the heartbeat.

## Access

There is no sign-in yet. When `PROXY_SECRETS` is set (the hosted copy), the API answers only requests carrying the web app proxy's secret header `x-builtiz-proxy-secret`, except `/api/healthz`, `/api/readyz` and `/api/status`, which the host and the uptime check call directly. It takes up to two values, so a rotation drops no request. A self-hosted copy leaves it unset.

## Load test

`apps/api/loadtest/` runs the compiled worker against real Postgres and an out-of-process fake network that keeps a ledger, with faults (`kill -9`, Postgres restart, dropped connections, two workers at once). Brief, targets and results: `docs/load-test.md`.

## Known gaps

- The claim lives on `posts`; it moves to post targets (one per connected account) when sign-in and connections exist. The first migration was regenerated on 19 Nov, which is fine only because no database is deployed yet.
- Held reasons, the release job and the late drain's spacing (one late post per account every 30 minutes) are not built: the sweeper re-queues late posts at once, and `PUBLISHING_PAUSED` simply stops claims.
- A network that cannot check exactly (X, LinkedIn) leaves a post `unconfirmed` until the person settles it; nothing does that yet.
- If the connection freezes while a new post is being saved, the API cannot know whether it was saved, and answers with an error. Creating a post needs a key the caller can repeat safely; it comes with the composer's API.
- Nothing calls `/api/status` yet: an uptime check with an alert is set up with hosting, and the app's "posting has stopped" banner and the container health check come with their own pieces.
- The API's pg-boss client connects through the dedicated pooler in transaction mode and only sends jobs. Confirm on first deploy that sending works there.

## Hosting

`render.yaml` defines the API (web service) and worker (background worker) from one `Dockerfile`, in the database's region. The worker gets 90 seconds to finish posts it is sending when a deploy stops it. Backups and the restore drill: `docs/backup-and-restore.md`. Security pass: `docs/security.md`. Self-hosting needs the same image plus Postgres (`docker-compose.yml` has Postgres for local use).

Which branch deploys where (rules in `CLAUDE.md`, "Branches and deploys"):

| Until launch | From launch |
|---|---|
| `dev` deploys to a private instance with sign-ups off | `main` deploys to production |

`render.yaml` sets no `branch`, so its services follow the branch the Render Blueprint is linked to: `dev` until launch, then `main`. Vercel's production branch moves the same way. CI runs on every pull request and on pushes to `dev` and `main`.
