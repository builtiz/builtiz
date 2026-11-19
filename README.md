# Builtiz

The marketing platform for solo builders. Builtiz drafts posts in your voice, shapes them for X, LinkedIn and Bluesky, and publishes them on schedule.

**Status:** early development. Not usable yet. See `docs/PROGRESS.md`.

Builtiz will be open source and self-hostable: one container plus Postgres. The licence is not chosen yet.

Most of this code is written with AI assistance (Claude) and reviewed by the maintainer.

## Run it locally

Needs Node 22, pnpm 10 (`corepack enable`) and Docker.

```sh
docker compose up -d          # Postgres on localhost:5432
cp .env.example .env
pnpm install
pnpm build
pnpm db:migrate
pnpm --filter @builtiz/api start    # API on :3000
pnpm --filter @builtiz/api worker   # worker
pnpm test
```

Schedule a post:

```sh
curl -X POST localhost:3000/api/posts -H 'content-type: application/json' \
  -d '{"text":"hello","publishAt":"2030-01-01T09:00:00Z"}'
```

## Layout

- `apps/web`: web app (Next.js)
- `apps/api`: API and worker (NestJS)
- `packages/db`: schema and migrations (Drizzle, Postgres)
- `packages/queue`: job queue in Postgres (pg-boss)

How it fits together: `docs/architecture.md`.
