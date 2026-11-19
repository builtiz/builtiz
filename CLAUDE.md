# Builtiz

Builtiz is the marketing platform for solo builders: it drafts posts in the builder's voice, shapes them for X, LinkedIn and Bluesky, and publishes them on schedule. Chintan is the solo founder and the first user. This repo holds the product code. The working log and decisions live in `builtiz/ops` and the claude.ai Project "Social Message Scheduling".

## Every session

1. **Start:** read `docs/PROGRESS.md` (what is built, what is next) and `docs/architecture.md` (how the pieces fit).
2. **Decisions:** the Decision Register is the authority and wins every conflict: https://claude.ai/artifact/USS5XXCi3AwN7accdjqx7Y. Entry point: the Hub, https://claude.ai/artifact/CzyFwywqDkeT2n8EiXmeJQ. If you cannot open them, work from `docs/PROGRESS.md` and ask Chintan for any decision it does not record.
3. **End:** update `docs/PROGRESS.md` with what changed and what comes next. When code changes something `docs/architecture.md` states, fix it in the same commit.

## Commands

Node 22 and pnpm 10 (`corepack enable`). Local Postgres: `docker compose up -d`, then `cp .env.example .env`.

- `pnpm install`, `pnpm build`, `pnpm typecheck`, `pnpm test` (tests need `DATABASE_URL`).
- `pnpm db:generate` after changing `packages/db/src/schema.ts`; commit the generated migration.
- `pnpm db:migrate` applies migrations (needs a build first).

## Code rules

- **Green before push:** `pnpm typecheck`, `pnpm build` and `pnpm test` pass locally. CI runs the same and builds the Docker image.
- **Test first** for publishing, scheduling, auth and billing. Tests run against real Postgres, never mocks of it.
- **Exactly once:** a post goes out once or is marked failed, never twice. Publishing claims a post with a conditional status update before calling a network; keep that claim, and add a test for any new path to a network.
- **Queue behind one module:** only `packages/queue` imports pg-boss. Everything else calls its functions.
- **One region:** API, worker and database run in the same region. The worker connects to Postgres directly; the API uses the pooler. Browsers upload media straight to object storage.
- **Stack:** decided 18 Nov 2026; the register row and Blueprint section 3 hold it. Ask before adding a framework, a dependency or a service that is not in it.
- **Postiz** is a source of ideas and behaviour. All code here is written fresh. Never copy its code.
- **Connected pieces:** before building a feature, list what else it touches (landing page, public docs, self-host guide, MCP server, a listing), and bring the list to Chintan to approve. Build nothing connected until approved. If there are none, say "no connected pieces".

## Standing rules

- **Public-safe:** this repo will be public. Write every file, commit message and comment as if anyone will read it. No account details, vendor trials, legal notes or personal details; those belong in the Project and the register.
- **Secrets** live in 1Password. Refer to them by item name. Never commit a key; `.env` is ignored.
- **Chintan's hands:** passwords, cards, sign-ups, legal attestations and permission grants. Everything else is yours.
- **Public posts** each wait for Chintan's approval of that post.
- **Decisions** are brought to Chintan one at a time and recorded in the register before anything is built on them.
- **Questions for Chintan** are batched up to five, numbered, after research done that day: the question and why it needs him; what the research found, with sources; every real option with pros, cons and cost; one recommendation with the reason and what would change it; a confidence percentage. Ask once.
- **Blocked by a rule:** do not work around it and do not quietly settle for less. Write an exception request (what is blocked, by which rule, what you would do instead, what it gains, what it risks) and carry on with other work.

## How to talk to Chintan

Lead with the answer or the decision needed, then the reason. Plain words, short sentences. For every change, say in one line what it means for a user. Code, commands and numbers stay exact.
