# Architecture

As of 18 Nov 2026. The decision and costs are in the Decision Register and Blueprint section 3; this file describes the code.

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

1. `POST /api/posts {text, publishAt}` inserts a row with status `scheduled` and sends a job that starts at `publishAt`.
2. The worker picks the job up when it is due (it polls every second).
3. `publishPost` claims the post: `UPDATE posts SET status='publishing' WHERE id=$1 AND status='scheduled' RETURNING`. Only one delivery can win, so a duplicate job does nothing.
4. The winner calls the network. Success sets `posted`; an error sets `failed` and is not retried, because a retry after an unclear error could post twice.

Only a fake network exists today (`fake-network.ts`). The planned design for real networks is parked in `docs/connectors.md`.

## Known gaps

- Insert and send are two steps. If the process dies between them, a post stays `scheduled` with no job. Fix before real users: a sweeper that re-sends jobs for overdue `scheduled` posts, or send inside the same transaction.
- A network error after the request was sent leaves us unsure whether it posted. The real connectors need an `unconfirmed` state that checks the network before any retry.
- The API's pg-boss client connects through the pooler. Confirm on first deploy that pg-boss works in transaction mode; if not, give the API a direct connection too.

## Hosting

`render.yaml` defines the API (web service) and worker (background worker) from one `Dockerfile`, in the database's region. Self-hosting needs the same image plus Postgres (`docker-compose.yml` has Postgres for local use).

Which branch deploys where (rules in `CLAUDE.md`, "Branches and deploys"):

| Until launch | From launch |
|---|---|
| `dev` deploys to a private instance with sign-ups off | `main` deploys to production |

`render.yaml` sets no `branch`, so its services follow the branch the Render Blueprint is linked to: `dev` until launch, then `main`. Vercel's production branch moves the same way. CI runs on every pull request and on pushes to `dev` and `main`.
