# Progress

Read this first in every session. Update it last. Public-safe: product state only.

## Now

The product is now built one thin slice at a time, end to end (decided 20 Nov): table, API, screen and tests in one pull request, with the tests as the spec. Slice 1, "Draft", is built: a person can write a draft with a title and a text, have it saved as they type, come back and edit it, see all their drafts, and delete one. Nothing in the web app schedules or posts yet.

Under it sits phase 3, the engine: the queue part of the v1 publishing core is built (attempt phases, the "checking" state and its check, the sweeper, one post at a time per account, 10 at once per worker) and passes the load test: 0 posts sent twice in every scenario, 500 posts due in one minute go out within 1 second of their time, and a killed worker's posts are settled by the sweeper and checks; a 2-hour soak of 5,122 posts held steady. The private instance is live since 20 Nov: API and worker on Render, the web app on Vercel, Postgres 17 on Supabase, with checked TLS. No real networks and no sign-in yet. Work lands on `dev`; `main` stays at the skeleton until v1.

## Done

| Date | What |
|---|---|
| 2026-11-20 | Slice 1, "Draft": tables `drafts` and `draft_versions` (migration 0002), the `/api/drafts` routes, and the first screens of the web app in the "Airy" look (side menu, top bar, the list of drafts, a composer that saves as you type). A save names the revision it changes, so of two saves at once one wins and the other is told; a failed save keeps the text in the browser. Deleting hides a draft and keeps its row. The web app reaches the API through its own proxy route, for drafts only. One independent code review, 11 findings, fixed in the same pull request. The web app's base was then chosen (20 Nov): Tailwind 4, shadcn/ui on Radix and Lexical, with shared components that every later screen uses (`docs/design-system.md`). The post editor marks links, hashtags and text past the limit, and grows with the text. A request body the API cannot read gets a plain sentence. After a study of 18 screens in the best writing and scheduling tools, the composer lost its boxes (text sits on the page, the count is under it), Write became two panes (the list of drafts stays on the left, the open draft is beside it), the side menu holds places only with a count, and list rows got an edit time and a menu with Duplicate and Delete. The list can be searched by title and text, and `N` starts a new draft. 94 tests |
| 2026-11-20 | The private instance is live: API and worker on Render (Oregon) from `dev`, the web app on Vercel (Portland functions), Supabase in Oregon. Health and status checks answer ok; every database connection uses TLS. The worker's first start beat the API's migrations and crashed once; the worker now waits for the migrations and the queue before it starts. 63 tests |
| 2026-11-20 | Local and CI moved to Postgres 17, the hosted project's version: all 59 tests pass on 17.12, and the local restore drill passes with `pg_dump` 17 (15 tables, every count the same). A `pg_dump` 16 refuses a 17 server, so backups use version 17 |
| 2026-11-20 | Supabase project created: West US (Oregon), Postgres 17.12, IPv4 add-on on, SSL enforced, Data API off; security advisor clean. Supabase's root certificate ships in the image, and `render.yaml` sets `DATABASE_CA_FILE`; the API uses Supabase's dedicated pooler, the worker and migrations the direct host |
| 2026-11-20 | Database time limits: every pool gives up on a connection or a reply at a set limit, a connection that timed out is thrown away, and transactions carry lock and statement limits. A new `freeze` load test stops the worker's database connection without closing it: after a 45 s and a 150 s freeze all 150 posts went out once, with no crash. The 150 s run found that pg-boss can hand out a job after the worker stopped waiting for it, which left 4 posts 11 minutes late; publish jobs now run again (up to 3 times), and the rerun's worst was 259 s. Database error log lines no longer carry the statement and its values. 59 tests |
| 2026-11-20 | Status check: `GET /api/status` fails (503, with plain sentences) when the worker's 30-second heartbeat is over 2 minutes old, a post is over 10 minutes late, or the sweeper is late. Checked end to end: it turned red 121 s after the worker was killed. New table `job_runs` (migration 0001). 53 tests |
| 2026-11-20 | 2-hour soak on the queue core: 5,122 posts, all once, worst 1.84 s late, memory growth 3.4 MB an hour, at most 9 worker connections. `DATABASE_CA_FILE`: TLS with a certificate check on every database connection, checked against a local TLS-only Postgres. 44 tests |
| 2026-11-20 | Queue part of the publishing core built (`docs/publishing-core.md`): claim with an attempt row, a shared HTTP client that tells "not sent" from "unknown", outcomes (posted, back-off, failed, unconfirmed), the check, the sweeper, `PUBLISHING_PAUSED`, `PUBLISH_CONCURRENCY`, v1 queue settings; migrations install the queue. First migration regenerated (status as text). 40 tests. Load test on it (`docs/load-test.md`): burst median 0.26 s, worst 1.0 s late; faults, kill, drop, Postgres restart and overlap all settle every post once |
| 2026-11-19 | Queue load test: harness in `apps/api/loadtest/` (fake network in its own process with a ledger, faults: `kill -9`, Postgres restart, dropped connections, two workers), brief and baseline in `docs/load-test.md`. Baseline: 0 posts sent twice in every run; burst lateness median 227 s, worst 455 s; a killed worker leaves its post claimed; a dropped connection or a Postgres restart crashed the worker. After the fixes: both faults and a deploy overlap settle 150 of 150 posts once |
| 2026-11-19 | Security pass (`docs/security.md`): no secrets in history (gitleaks, now on every pull request); read-only CI token, actions pinned; `PROXY_SECRETS` closes the API to all but health checks until sign-in exists; pools survive dropped connections; named connections; leaner image; migrations over `DIRECT_DATABASE_URL`. 17 tests |
| 2026-11-19 | Backup pass (`docs/backup-and-restore.md`). Local restore drill (`scripts/restore-drill.sh`), Postgres 16.15: PASS on the test database and on the load test database (13 tables, 1,850 posts, 1,852 queue jobs, every count the same; dump 1 s, restore under 1 s). The hosted drill and a real restore are written step by step; 4 gaps listed |
| 2026-11-19 | Deep dive before building: a `CLAUDE.md` rule that every screen or feature starts with fresh research and a short brief, then is built one component at a time with its tests; the design docs are a starting point, not a spec |
| 2026-11-19 | Plain words for users: `docs/ui-copy.md` (rules, glossary, banned words) and `pnpm check:copy` in CI; a `CLAUDE.md` rule for every session. Renames decided: Scheduled, X account (Social accounts), On hold, AI assistant; a network's raw error text is never shown. Home page line and 3 API error messages rewritten |
| 2026-11-19 | Hosting price checks done before the first deploy; the plan choice is made when hosting starts |
| 2026-11-19 | v1 scope settled: X, LinkedIn personal profile and Bluesky; build order Bluesky, X, LinkedIn; queue load test before the first real connector |
| 2026-11-19 | Licence decided: AGPL-3.0 for the whole product, the hosted version running the same code. `LICENSE` added; every package declares `AGPL-3.0-only`. A contributor agreement comes before the first outside contribution |
| 2026-11-19 | Insert-then-send gap closed: a post and its publish job are saved in one transaction, so a post can no longer be saved without its job. New test: a queue failure leaves no post behind. 7 tests |
| 2026-11-18 | Branches: `dev` takes every pull request (squash merge) and will deploy to the private instance; `main` is production from launch, updated by release pull requests |
| 2026-11-18 | This repo goes public at launch with its full history. Rules for commits, pull requests, issues and CI logs in `CLAUDE.md`, "Public on GitHub"; pull request template added |
| 2026-11-18 | First push. CI run 1 green on `main`: typecheck, build, 6 tests against Postgres 16, Docker image build |
| 2026-11-18 | Dockerfile (one image for API and worker), `render.yaml`, CI workflow (typecheck, build, test, image build) |
| 2026-11-18 | Compiled API and worker checked end to end locally: a post due in 2 s was posted 0.5 s after its time |
| 2026-11-18 | Scheduling path: create a post, publish it on time, exactly once. 6 tests against real Postgres, including 10 racing deliveries giving 1 post |
| 2026-11-18 | Monorepo: `apps/web` (Next.js), `apps/api` (NestJS API and worker), `packages/db` (Drizzle), `packages/queue` (pg-boss). Node 22, pnpm 10, ESM |

## Next

1. The next slices, one pull request each: 2 Schedule and approve, 3 Week, 4 Connect Bluesky, 5 Sign-in, 6 More accounts and a version per network, 7 Results, 8 AI drafting.
2. Drafts on the hosted copy: the web app's proxy stays off until `API_URL` is set on the web host (with `PROXY_SECRET`, which the hosted API asks for). With no sign-in, turning it on opens the drafts to anyone who has the web app's address, so it waits for sign-in or for the web app's address being closed to others. New tables also need row-level security turned on there, as the first three have.
3. On the hosted copy: the uptime alert on `/api/status` (Better Stack's free plan, decided 20 Nov; one monitor, email alerts), the load test (24-hour soak) and the first hosted restore drill.
4. Branch protection on `dev` and `main` at launch: GitHub's free plan offers it on public repos only. (Squash and merge commits were allowed on 19 Nov.)

## Open decisions

- Launch date.
- How long a deleted draft's row is kept before it is removed for good. Today it is kept without limit.
