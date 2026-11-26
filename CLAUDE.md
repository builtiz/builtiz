# Builtiz

Builtiz is the marketing platform for solo builders: it drafts posts in the builder's voice, shapes them for X, LinkedIn and Bluesky, and publishes them on schedule. Chintan is the solo founder and the first user. This repo holds the product code. The working log and decisions live in `builtiz/ops` and the claude.ai Project "Social Message Scheduling".

## Every session

1. **Start:** read `docs/PROGRESS.md` (what is built, what is next) and `docs/architecture.md` (how the pieces fit).
2. **Decisions:** the Decision Register is the authority and wins every conflict: https://claude.ai/artifact/USS5XXCi3AwN7accdjqx7Y. Entry point: the Hub, https://claude.ai/artifact/CzyFwywqDkeT2n8EiXmeJQ. If you cannot open them, work from `docs/PROGRESS.md` and ask Chintan for any decision it does not record.
3. **End:** update `docs/PROGRESS.md` with what changed and what comes next. When code changes something `docs/architecture.md` states, fix it in the same commit.
4. **One session per phase:** a slice runs as four sessions (research, build, reviews, wrap-up), each handed over through a note. How, in `docs/slice-recipe.md`.
5. **Token log (until 1 Dec 2026):** before a session closes, run `node scripts/session-tokens.mjs` and add its row to the Token Log. How, in `docs/slice-recipe.md`.

## Before you…

These files hold the rules for one kind of work. Read the one that fits before you start; the folder files also load by themselves when you work in that folder.

| Before you… | Read |
|---|---|
| Start a slice (a feature, end to end) | `docs/slice-recipe.md`: the order, with the data names and the decisions agreed before any code |
| Build or change a screen | `apps/web/CLAUDE.md` and `docs/design-system.md` |
| Change a table, an index or a migration | `packages/db/CLAUDE.md` |
| Add or change an API route | `apps/api/CLAUDE.md` |
| Write words a person sees | `docs/ui-copy.md` |
| Commit, push or open a pull request | `docs/public-repo.md` |

## Commands

Node 22 and pnpm 10 (`corepack enable`). Local Postgres: `docker compose up -d`, then `cp .env.example .env`.

- `pnpm install`, `pnpm build`, `pnpm typecheck`, `pnpm test` (tests need `DATABASE_URL`).
- `pnpm test` also runs the web app's tests, which need no database.
- **Tests empty the tables they use.** Never run them on a database someone is trying the app on: give tests their own database, and the running app another.
- `pnpm check:copy` checks the words people see against `docs/ui-copy.md`: text in screens, API refusals, and sentences in `apps/web/lib` and in the API's emails and controllers.
- `pnpm db:generate` after changing `packages/db/src/schema.ts`; commit the generated migration.
- `pnpm db:migrate` applies migrations (needs a build first).
- `pnpm db:studio` opens a viewer for the tables of the database `DATABASE_URL` names. If its port is taken, run `pnpm --filter @builtiz/db exec drizzle-kit studio --port <another>`.

## Code rules

- **Green before push:** `pnpm typecheck`, `pnpm build`, `pnpm test` and `pnpm check:copy` pass locally. CI runs the same and builds the Docker image.
- **Test first** for publishing, scheduling, auth and billing, and for any rule that protects a person's work. Tests run against real Postgres, never mocks of it.
- **Exactly once:** a post goes out once or is marked failed, never twice. Publishing claims a post with a conditional status update before calling a network; keep that claim, and add a test for any new path to a network.
- **Queue behind one module:** only `packages/queue` imports pg-boss. Everything else calls its functions.
- **One region:** API, worker and database run in the same region. The worker connects to Postgres directly; the API uses the pooler. Browsers upload media straight to object storage.
- **Stack:** decided 18 Nov 2026; the register row and Blueprint section 3 hold it. Ask before adding a framework, a dependency or a service that is not in it. Inside the web app, whose base is in `docs/design-system.md`, use a maintained library before building a piece by hand, check its licence fits AGPL-3.0, and name it in the pull request.
- **One product, one look:** every screen is built from the shared components and tokens in `docs/design-system.md`. The menu holds places, never a person's content.
- **One word per idea, in code too.** A thing has one name in the database, the API, the code and the docs; check the names in use before adding one. "Version" means a network's wording as people see it, never an earlier save: the save counter is `revision`, and a draft's words are in `draft_texts`.
- **Plain words for users:** UI and email text, and API and MCP answers, follow `docs/ui-copy.md`. Never show internal terms, error codes or a network's raw error text.
- **Design for the person, not the slice.** Walk the person's jobs and count their clicks; build everything people expect of the feature, then what adds more value, in the same slice; recommend what you would pick for the user. Details in `docs/slice-recipe.md`.
- **A screen is checked the way a person uses it, and its words are read on the screen,** before Chintan sees it: real clicks, typing and drags; the reviews and the copy pass in `docs/slice-recipe.md` run without being asked; each finding is judged, not just applied.
- **A slice follows `docs/slice-recipe.md`, in its order.** Do not show Chintan a screen before its reviews are quiet. Measure speed; do not assume it.
- **Postiz** is a source of ideas and behaviour. All code here is written fresh. Never copy its code.
- **Connected pieces:** before building a feature, list what else it touches (landing page, public docs, self-host guide, MCP server, a listing), and bring the list to Chintan to approve. Build nothing connected until approved. If there are none, say "no connected pieces".

## Branches and deploys

- **`dev`** is the default branch. Every pull request targets `dev` and is squash-merged, so `dev` gets one commit per pull request, titled by it.
- **`dev` deploys to the private instance** (Render API and worker, Vercel web). Sign-ups are off; Chintan is the only user.
- **`main` is production.** It holds the skeleton until v1 is ready. At launch, a release pull request from `dev` into `main` is merged with a merge commit (never squash or rebase, so the two keep one history), and Render and Vercel move to `main`. Every later release is the same kind of pull request.
- Nobody pushes to `dev` or `main` directly. Both need green CI. GitHub enforces this from launch (its free plan protects public repos only); until then it is a rule.

## Public on GitHub

This repo goes public at launch with its full history. The full rules are in `docs/public-repo.md`; these three hold for every commit:

- **Never on GitHub:** secrets or keys; account, billing or vendor details; legal notes; personal details about Chintan; user data; links to private documents.
- **Commits carry GitHub's noreply address,** never a personal one. A machine's git setting may hold a personal address, so pass the noreply one on each commit and check `git log --format='%ae %ce' origin/dev..HEAD` before every push.
- **Pull requests** target `dev`, follow `.github/pull_request_template.md`, open as a draft, and are marked ready when CI is green.

## Standing rules

- **Public-safe:** every file, commit and pull request here will be public; the rules are in `docs/public-repo.md`.
- **Secrets** live in 1Password. Refer to them by item name. Never commit a key; `.env` is ignored.
- **Chintan's hands:** passwords, cards, sign-ups, legal attestations and permission grants. Everything else is yours.
- **Public posts** each wait for Chintan's approval of that post.
- **Decisions** are brought to Chintan one at a time and recorded in the register before anything is built on them.
- **Questions for Chintan** are batched up to five, numbered, after research done that day: the question and why it needs him; what the research found, with sources; every real option with pros, cons and cost; one recommendation with the reason and what would change it; a confidence percentage. Ask once.
- **Fable advises and reviews:** the advisor is Fable in every session here, parallel ones included (`advisorModel` in `.claude/settings.json`; do not change it). Every advice, audit and review agent is started with model `fable`. Added 25 Nov.
- **Blocked by a rule:** do not work around it and do not quietly settle for less. Write an exception request (what is blocked, by which rule, what you would do instead, what it gains, what it risks) and carry on with other work.

## How to talk to Chintan

- Start every reply with a TLDR of one to three short lines.
- **When a long piece of work ends, or when Chintan asks,** close with a summary of three parts, each in at most three short lines: the goal (what he asked for), the outcome (what is done and proven, what is fixed, what is left), and what needs his hands. Added 23 Nov, after he asked for "a TLDR on the TLDR".
- Keep the rest short and precise. Plain words, no jargon.
- Do everything you can yourself. Ask Chintan only for what only he can do, and ask for the smallest step that unblocks you; take it from there.
- When he must act outside the repo (hosting, DNS, sign-in apps, email, merges), give him one complete prompt to paste into Claude.ai, which drives his browser. The prompt stands on its own: the addresses, the 1Password item names, what to check and what to report. It keeps the guard rails: Claude.ai never types a secret (it places the cursor and he pastes), and it asks for his "yes" before any final Save, Create, Merge or Publish. Save the prompt in the session's notes folder too. Steps he follows by hand are only for what Claude.ai cannot do.
- For every change, say in one line what it means for a user.
- When a change can be seen, leave it running and give the links: the web app, the API, and the database viewer (`pnpm db:studio`). Use a demo database of its own, never the one tests run on.
- Never drop a risk or cost that bears on a decision; say it in one line.
- Code, commands and numbers stay exact.
