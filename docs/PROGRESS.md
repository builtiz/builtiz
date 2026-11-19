# Progress

Read this first in every session. Update it last. Public-safe: product state only.

## Now

Phase 1 skeleton: a post can be scheduled and published exactly once to a fake network. No real networks, no sign-in, no drafting yet.

## Done

| Date | What |
|---|---|
| 2026-11-18 | Monorepo: `apps/web` (Next.js), `apps/api` (NestJS API and worker), `packages/db` (Drizzle), `packages/queue` (pg-boss). Node 22, pnpm 10, ESM |
| 2026-11-18 | Scheduling path: create a post, publish it on time, exactly once. 6 tests against real Postgres, including 10 racing deliveries giving 1 post |
| 2026-11-18 | Compiled API and worker checked end to end locally: a post due in 2 s was posted 0.5 s after its time |
| 2026-11-18 | Dockerfile (one image for API and worker), `render.yaml`, CI workflow (typecheck, build, test, image build) |

## Next

1. First CI run on GitHub, including the image build (not yet built: the build sandbox could not reach Docker Hub).
2. Close the insert-then-send gap (see `docs/architecture.md`, Known gaps).
3. Create the Supabase project and Render services; first deploy behind a private URL.
4. Better Auth sign-in, then the first real network connector.

## Open decisions

- Open-source licence. No `LICENSE` file until it is decided.
- Database and host region (the blueprint pairs Render Oregon with Supabase us-west-2).
