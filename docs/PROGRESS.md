# Progress

Read this first in every session. Update it last. Public-safe: product state only.

## Now

Phase 1 skeleton is on GitHub and CI is green: a post can be scheduled and published exactly once to a fake network. No real networks, no sign-in, no drafting yet. Work now lands on `dev`; `main` stays at the skeleton until v1.

## Done

| Date | What |
|---|---|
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
2. Create the Supabase project (confirm us-west-2 to pair with Render Oregon) and the Render services from the Blueprint, linked to `dev`; first deploy behind a private URL.
3. One-day queue load test and the security and backup pass, owed under the 18 Nov stack decision, before any real network connector.
4. Better Auth sign-in, then the connectors in this order: Bluesky, X, LinkedIn (19 Nov). Each starts with a research pass on that network's API.

## Open decisions

- Launch date.
