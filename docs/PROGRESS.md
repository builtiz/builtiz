# Progress

Read this first in every session. Update it last. Public-safe: product state only.

## Now

Phase 3 (the engine) has started. The queue load test harness is built and its baseline run on today's skeleton: no post was ever sent twice, but the worker sends one post at a time (500 posts due in one minute post over about 8 minutes) and a post claimed by a worker that dies is never settled. The security and backup pass is done; its small fixes are in. No real networks, no sign-in, no drafting yet. Work lands on `dev`; `main` stays at the skeleton until v1.

## Done

| Date | What |
|---|---|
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

1. Chintan, in GitHub settings: allow squash merges and merge commits (`dev` became the default branch on 19 Nov). Branch protection waits until launch: GitHub's free plan offers it on public repos only.
2. Once the open questions below are answered: build the queue part of the v1 publishing core (attempt phases, the "checking" state and its check, the sweeper and late drain, the v1 queue settings, the publishing pause), test first, then run the full load test against it: burst, all faults, overlap and a 2-hour soak.
3. Hosting: Supabase project (West US, Oregon), Render from the Blueprint linked to `dev`, Vercel for `apps/web`. Then move local and CI to the project's Postgres version, repeat the load test there (24-hour soak) and run the first hosted restore drill.
4. Better Auth sign-in, then the connectors in this order: Bluesky, X, LinkedIn (19 Nov). Each starts with a research pass on that network's API.

## Open decisions

- What the load test runs against: today's skeleton, the queue part of the v1 publishing core first, or the whole v1 core first.
- How the worker reaches the hosted database (a direct connection or the session pooler).
- Launch date.
