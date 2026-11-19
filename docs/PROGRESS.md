# Progress

Read this first in every session. Update it last. Public-safe: product state only.

## Now

Phase 1 skeleton is on GitHub and CI is green: a post can be scheduled and published exactly once to a fake network. No real networks, no sign-in, no drafting yet. Work now lands on `dev`; `main` stays at the skeleton until v1.

## Done

| Date | What |
|---|---|
| 2026-11-19 | Connector design sketched and parked in `docs/connectors.md`: app keys and user tokens, our API, the connector interface, each network's endpoints, open questions. A full research pass comes before any connector is built |
| 2026-11-18 | Branches: `dev` takes every pull request (squash merge) and will deploy to the private instance; `main` is production from launch, updated by release pull requests |
| 2026-11-18 | This repo goes public at launch with its full history. Rules for commits, pull requests, issues and CI logs in `CLAUDE.md`, "Public on GitHub"; pull request template added |
| 2026-11-18 | First push. CI run 1 green on `main`: typecheck, build, 6 tests against Postgres 16, Docker image build |
| 2026-11-18 | Dockerfile (one image for API and worker), `render.yaml`, CI workflow (typecheck, build, test, image build) |
| 2026-11-18 | Compiled API and worker checked end to end locally: a post due in 2 s was posted 0.5 s after its time |
| 2026-11-18 | Scheduling path: create a post, publish it on time, exactly once. 6 tests against real Postgres, including 10 racing deliveries giving 1 post |
| 2026-11-18 | Monorepo: `apps/web` (Next.js), `apps/api` (NestJS API and worker), `packages/db` (Drizzle), `packages/queue` (pg-boss). Node 22, pnpm 10, ESM |

## Next

1. Chintan, in GitHub settings: make `dev` the default branch; allow squash merges and merge commits. Branch protection waits until launch: GitHub's free plan offers it on public repos only.
2. Close the insert-then-send gap (see `docs/architecture.md`, Known gaps).
3. Before hosting, the owed price checks: whether Render's Hobby workspace allows a paid product, and the Supabase second-project price.
4. Create the Supabase project (confirm us-west-2 to pair with Render Oregon) and the Render services from the Blueprint, linked to `dev`; first deploy behind a private URL.
5. Better Auth sign-in, then the first real network connector, after the research pass in `docs/connectors.md`. Open with Chintan: whether the one-day load test and the security and backup pass, owed under the stack decision, come before this step.

## Open decisions

- Open-source licence. No `LICENSE` file until it is decided.
- Launch date.
