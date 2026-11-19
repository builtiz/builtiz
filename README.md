# Builtiz

The marketing platform for solo builders. Builtiz drafts posts in your voice, shapes them for X, LinkedIn and Bluesky, and publishes them on schedule.

**Status:** early development. Not usable yet. See `docs/PROGRESS.md`.

Builtiz is open source under the GNU Affero General Public License v3.0 (`LICENSE`), and self-hostable: one container plus Postgres. The hosted version runs the same code; nothing is held back.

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

## Licence

AGPL-3.0-only. If you run a modified copy as a service, you must offer its source to the people who use it. Contributions will be accepted under a contributor agreement, to be added before the first outside contribution.
