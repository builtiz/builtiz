# Architecture

As of 20 Nov 2026. The decision and costs are in the Decision Register and Blueprint section 3; this file describes the code.

## Pieces

| Piece | Where | What it does |
|---|---|---|
| Web app | `apps/web` (Next.js) | What users see. Hosted on Vercel. The app frame and Write, which shows the list of drafts and the open draft side by side (one at a time on a narrow window); the other menu items open a page that says it is not ready. Every screen is built from shared components on one set of tokens (`docs/design-system.md`): Tailwind 4, shadcn/ui on Radix, and Lexical for the post editor. |
| API | `apps/api/src/main.ts` (NestJS) | HTTP API under `/api`. Saves drafts; creates posts and schedules them. |
| Worker | `apps/api/src/worker.ts` | Same code and image as the API, different command. Takes due jobs and publishes. |
| Migrations | `apps/api/src/migrate.ts` | Applies `packages/db/migrations`. Runs before each API deploy. |
| Database | `packages/db` (Drizzle, Postgres) | Schema, client, migrations. |
| Shared shapes | `packages/contracts` | The shapes and limits the API answers in and the web app reads, written once, with checks the web app runs on every answer. |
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

## Drafts

A draft is one thing to say, before it is approved or has a time. Nothing here reaches the publishing pipeline yet.

| Table | Holds |
|---|---|
| `drafts` | `account_id` (default `local`, as on `posts`), `title`, `revision` (the count of saves), `created_at`, `updated_at` (to the millisecond), `deleted_at`. Indexed by account, edit time and id for the list |
| `draft_texts` | The words for one family of networks (networks that take the same kind of text): `draft_id`, `network_family`, `text`. One row per draft and family. Only `short` (X, Bluesky) exists today, so a draft has one row; more families are more rows and a wider check constraint |

| Route | Does |
|---|---|
| `POST /api/drafts {id?, title?, text?}` | Saves a new draft. The caller may choose the `id` (a UUID): the same request sent again answers the first draft (200) and makes no second one |
| `GET /api/drafts?q=` | The account's drafts, newest edit first, each with the first 140 characters of its text. 50 to a page; `next` is the mark to send as `after` for the following page, and `total` counts all the account's drafts. With `q`, only drafts whose title or text holds those words, in any letter case; `%` and `_` are plain characters |
| `GET /api/drafts/:id` | One draft: `id`, `title`, `text`, `revision`, `createdAt`, `updatedAt` |
| `PATCH /api/drafts/:id {title?, text?, revision}` | Saves a change to the revision the caller read |
| `DELETE /api/drafts/:id` | Sets `deleted_at`. The row stays and is hidden from every read |
| `POST /api/drafts/:id/restore` | Undoes a delete: the draft is back as it was |

Rules, each with a test (`apps/api/test/drafts.test.ts`):

- **Account.** `currentAccount()` (`account.ts`) answers `local` until sign-in exists. Every draft query (`drafts.ts`) takes the account and puts it in its `WHERE`, so an id that is not the account's answers "not found", the same as a deleted or missing one.
- **Two saves at once: a save from an older copy is refused.** `revision` counts the saves and goes up by one on each. It is not a history: earlier words are not kept. A save runs `UPDATE … WHERE revision = $n` in a transaction, so of several saves made at the same moment one wins and the others answer 409 with a plain sentence. The API never replaces a newer text with an older copy. The composer then asks the person which text to keep, showing the other text; the saver's tests cover that choice.
- **Limits.** A title holds 120 characters and a text 10,000, counted as the database counts them (an emoji is 1 or more). The API refuses more in plain words, and a check constraint on each column is the backstop. Text the database cannot hold (a NUL character, half of an emoji) is refused the same way. The 280 the composer counts against is a constant in `apps/web/lib/drafts-api.ts` until the network rules exist; the editor marks the text past it.

The saving rules are plain code in `apps/web/lib/draft-saver.ts`, with their own tests (`draft-saver.test.ts`, run by `pnpm test`); the composer only shows what the saver says. One list of drafts lives in the browser (`drafts-store.ts`): the Write screen and the menu's count read it, and a save changes one row in it without reading the list again. The saver saves 0.8 seconds after typing stops, one save at a time, and tries a failed save again by itself after 2, 5 and 15 seconds. Until the API has the text it is also kept in the browser's local storage under the account's name, when the browser allows that, so a failed save, a reload or a closed tab keeps the text in that browser; it is sent again when the draft is next opened there. Kept text is sent with the revision it was typed on, so if the draft changed in between, the person is asked which text to keep. If the draft is gone, the kept text is shown with a button to save it as a new draft.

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

The web app's proxy is the route `apps/web/app/api/drafts/[[...path]]/route.ts`. Browsers call the web app's own address; the route passes on only `/api/drafts` (with its search words and page mark), `/api/drafts/<id>` and `POST /api/drafts/<id>/restore`, only JSON bodies, and only calls whose `Origin` (when a browser sends one) is the web app itself. It adds the secret header from `PROXY_SECRET` and gives up after 15 seconds. `API_URL` says where the API answers: in development it defaults to `http://localhost:3000`, and anywhere else the proxy answers "not turned on" until it is set. It is not set on the hosted copy: with no sign-in, setting it would open the drafts to anyone who has the web app's address.

## Speed

Measured 20 Nov 2026 on a laptop, against 100,000 drafts with 10,000 in one account. The numbers are the middle of 5 runs.

| What | Time | How |
|---|---|---|
| A page of the list | 3 ms | Walks `drafts_account_updated_idx` and reads 51 rows. Before the index's sort order matched the query's, it sorted all 10,000 (10 ms) |
| A search | 30 ms | Reads every draft of the account (`ILIKE`). Fine for thousands of drafts; an account with far more needs a trigram index |
| Read one draft, save one draft | 1 ms, 2 ms | By primary key; a save updates one draft row and its one text row |

The web app, from a production build (gzip): 200 KB of JavaScript on any screen (React, Next.js, the shared components), 246 KB on Write, 250 KB with a draft open. The editor (84 KB) is not in that: it loads beside the request for the draft, and the text shows as plain text until it is there. A save changes one row in the browser's list and reads nothing again; search waits 200 ms after the last key.

## Request bodies

The API reads JSON and form bodies itself (`request-body.ts`, 100 KB at most), so a body it cannot read, or one that is too large, is answered with a Builtiz sentence in the usual shape, for every route.

## Load test

`apps/api/loadtest/` runs the compiled worker against real Postgres and an out-of-process fake network that keeps a ledger, with faults (`kill -9`, Postgres restart, dropped connections, two workers at once). Brief, targets and results: `docs/load-test.md`.

## Known gaps

- Sign-in must do five things for drafts: answer the real account in `currentAccount()`; drop the `local` default on `drafts.account_id` so a forgotten account fails loudly; put the signed-in account in the browser's kept-text key (`KEPT_FOR_ACCOUNT` in `apps/web/lib/kept-text.ts`) and clear it at sign-out; and empty the two places the browser remembers drafts in memory at sign-out, the list (`apps/web/lib/drafts-store.ts`) and the drafts opened before (`opened` in `apps/web/lib/draft-saver.ts`), so the next person never sees a flash of the last person's text.
- If a delete follows a save that did not land, the unsaved text stays in the browser for up to 30 days so Undo can bring it back.
- Both draft tables have row-level security on with no policy, set by their migration. With no policy, only the role that owns the tables (the one that ran the migration) and a superuser can read or write them, so the app must connect as that role: as another role it would see an empty list and fail every save, with no clear message. Local, CI and the hosted copy all connect as the owner today; no test covers another role yet. The three older tables get row-level security by hand on the hosted copy, not from a migration. A deleted draft's row and text are kept without limit. A clean-up after a set time needs a decision on that time.
- The web app's tests cover its plain code: the saving rules, the shared list, and the list's age groups and arrow-key moves. The screens themselves and the proxy's checks were checked by hand in a browser and with `curl`.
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
