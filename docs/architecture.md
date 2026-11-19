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

1. `POST /api/posts {text, publishAt}` inserts a row with status `scheduled` and sends a job that starts at `publishAt`, both in one transaction (`inTransaction` in `packages/db`; the queue writes its job on the same connection). A post is never saved without its job.
2. The worker picks the job up when it is due (it polls every second).
3. `publishPost` claims the post: `UPDATE posts SET status='publishing' WHERE id=$1 AND status='scheduled' RETURNING`. Only one delivery can win, so a duplicate job does nothing.
4. The winner calls the network. Success sets `posted`; an error sets `failed` and is not retried, because a retry after an unclear error could post twice.

Only fake networks exist today: `fake-network.ts` in the same process (tests), and `http-fake-network.ts`, which calls the load test's fake network server over HTTP when `FAKE_NETWORK_URL` is set.

## Connections

| Service | Pool | Name in `pg_stat_activity` |
|---|---|---|
| API | Drizzle, 5 | `builtiz-api` |
| API queue | pg-boss, 3 | `builtiz-api-queue` |
| Worker | Drizzle, 5 | `builtiz-worker` |
| Worker queue | pg-boss, 3 | `builtiz-worker-queue` |
| Migrations | 1, over `DIRECT_DATABASE_URL` when set | none |

Every pool listens for its error event: a connection the database drops is logged and replaced, never a crash.

## Access

There is no sign-in yet. When `PROXY_SECRETS` is set (the hosted copy), the API answers only requests carrying the web app proxy's secret header `x-builtiz-proxy-secret`, except `/api/healthz` and `/api/readyz`, which the host calls directly. It takes up to two values, so a rotation drops no request. A self-hosted copy leaves it unset.

## Load test

`apps/api/loadtest/` runs the compiled worker against real Postgres and an out-of-process fake network that keeps a ledger, with faults (`kill -9`, Postgres restart, dropped connections, two workers at once). Brief, targets and results: `docs/load-test.md`.

## Known gaps

- A network error after the request was sent leaves us unsure whether it posted. The real connectors need an `unconfirmed` state that checks the network before any retry.
- The API's pg-boss client connects through the pooler. Confirm on first deploy that pg-boss works in transaction mode; if not, give the API a direct connection too. It also still runs pg-boss's maintenance; the architecture has the API only send jobs.
- The worker runs one job at a time: about one post a second, so 500 posts due in one minute go out over about 8 minutes (`docs/load-test.md`).
- A post claimed by a worker that dies stays `publishing`: there is no sweeper yet.

## Hosting

`render.yaml` defines the API (web service) and worker (background worker) from one `Dockerfile`, in the database's region. The worker gets 90 seconds to finish posts it is sending when a deploy stops it. Backups and the restore drill: `docs/backup-and-restore.md`. Security pass: `docs/security.md`. Self-hosting needs the same image plus Postgres (`docker-compose.yml` has Postgres for local use).

Which branch deploys where (rules in `CLAUDE.md`, "Branches and deploys"):

| Until launch | From launch |
|---|---|
| `dev` deploys to a private instance with sign-ups off | `main` deploys to production |

`render.yaml` sets no `branch`, so its services follow the branch the Render Blueprint is linked to: `dev` until launch, then `main`. Vercel's production branch moves the same way. CI runs on every pull request and on pushes to `dev` and `main`.
