# Builtiz

Builtiz helps solo builders market what they ship: a post is written once, shaped for each network, and published on schedule (Bluesky, LinkedIn, Mastodon, X, Telegram and Discord live; Threads next; AI assistants that draft and schedule after the person's yes, then AI drafting in the builder's voice). Builtiz has one founder, who is also its first user. This repo holds the product code. The working log and decisions live in private notes. Their links are in `CLAUDE.local.md` at the main checkout's root, which Claude Code loads with this file there and in a session worktree under `.claude/worktrees/` (a worktree anywhere else needs its own copy); it is kept out of git and holds private links only.

## Every session

1. **Start:** run the `builtiz-start` skill. It fetches `dev`, lists the open pull requests through `gh api`, and reads "Now" and "Next" in `docs/PROGRESS.md` and the Register's newest rows. Then read the sections of `docs/architecture.md` for the area you touch (its contents list says where).
2. **Decisions:** the Decision Register (private) is the authority and wins every conflict. Entry point: the Hub (private). If you cannot open them, work from `docs/PROGRESS.md` and ask the founder for any decision it does not record.
3. **End:** update `docs/PROGRESS.md` with what changed and what comes next. When code changes something `docs/architecture.md` states, fix it in the same commit.
4. **One session per phase:** a slice runs as four sessions (research, build, reviews, wrap-up), each handed over through a note. How, in `docs/slice-recipe.md`.
5. **Token log (until 1 Dec 2026):** before a session closes, run `node scripts/session-tokens.mjs` and add its row to the Token Log. How, in `docs/slice-recipe.md`.
6. **Doc hygiene, in the pull request that finishes a feature** (and whenever docs feel stale):
   - `docs/PROGRESS.md` "Now" and "Next" are true for the day after the merge; nothing merged still says "draft", "waiting" or "next".
   - Search the docs for the feature's old state ("not built", "not yet", "soon", "nothing has run", an old address) and fix each hit; `README.md`, `apps/web/PRODUCT.md` and `apps/web/lib/site-claims.ts` say the same thing.
   - A new lesson goes into the folder file it is about, as one sentence; for each line added to this file, cut one.
   - Delete what the feature made untrue or unused (a brief, a screenshot, a "Known gaps" line), and update each changed doc's "As of" date. The Task Board, the Register and the Hub match the repo.

## Before you…

These files hold the rules for one kind of work. Read the one that fits before you start; the folder files also load by themselves when you work in that folder.

| Before you… | Read |
|---|---|
| Research before a slice or a decision | `docs/research-recipe.md`, run through the `builtiz-research` skill |
| Start a slice (a feature, end to end) | `docs/slice-recipe.md`: the order, with the data names and the decisions settled before any code |
| Work while another session has a pull request open | `docs/parallel-sessions.md` |
| Build or change a screen | `apps/web/CLAUDE.md` and `docs/design-system.md`; for a public page also `apps/web/PRODUCT.md`, `apps/web/DESIGN.md` and `docs/site-guide.md` |
| Add or re-check an AI assistant (its page and its Settings step) | `docs/assistant-recipe.md`, which starts with the founder's one kickoff message |
| Change a table, an index or a migration | `packages/db/CLAUDE.md` |
| Add or change an API route | `apps/api/CLAUDE.md` |
| Write words a person sees | `docs/ui-copy.md` |
| Commit, push or open a pull request | `docs/public-repo.md` |

## Commands

Node 22.22.0 or later in the 22.x series and pnpm 10 (`corepack enable`). Local Postgres: `docker compose up -d`, then `cp .env.example .env`.

- `pnpm install`, `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test` (tests need `DATABASE_URL`; the web app's tests, which it also runs, need no database).
- **Tests empty the tables they use.** Never run them on a database someone is trying the app on: give tests their own database, and the running app another.
- `pnpm check:copy` checks the words people see against `docs/ui-copy.md`: text in screens, API refusals, and sentences in `apps/web/lib` and in the API's emails and controllers. It also fails on the founder's name in any tracked file, when the names are set (`docs/public-repo.md`); with none it says "skipped".
- `pnpm db:generate` after changing `packages/db/src/schema.ts`, and commit the generated migration; `pnpm db:migrate` applies migrations (needs a build first).
- `pnpm db:studio` opens a viewer for the tables of the database `DATABASE_URL` names. If its port is taken, run `pnpm --filter @builtiz/db exec drizzle-kit studio --port <another>`.

## Code rules

- **Green before push:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm check:copy`, `pnpm check:captures` and `pnpm check:pins` pass locally. CI runs the same, the browser tests and the Docker image; how regressions are caught from there to production is in `docs/testing.md`.
- **Test first** for publishing, scheduling, auth and billing, and for any rule that protects a person's work. Tests run against real Postgres, never mocks of it.
- **Exactly once:** a post is never sent twice, and each delivery is confirmed, failed or unconfirmed. Unconfirmed means the network gave no clear answer, so the post may be there: never treat it as failed, and before any retry find out whether the first try was posted (read the network, or ask the person when it cannot say). Publishing claims a post with a conditional status update before calling a network; keep that claim, and add tests for all three outcomes for any new path to a network.
- **Queue behind one module:** only `packages/queue` imports pg-boss. Everything else calls its functions.
- **One region:** API, worker and database run in the same region. The worker connects to Postgres directly; the API uses the pooler. Browsers upload media straight to object storage.
- **Stack:** decided 18 Nov 2026; the register row and Blueprint section 3 hold it. Ask before adding a framework, a dependency or a service that is not in it. Inside the web app, whose base is in `docs/design-system.md`, use a maintained library before building a piece by hand, check its licence fits AGPL-3.0, and name it in the pull request.
- **One product, one look:** every screen is built from the shared components and tokens in `docs/design-system.md`. The menu holds places, never a person's content.
- **One word per idea, in code too.** A thing has one name in the database, the API, the code and the docs; check the names in use before adding one. "Version" means a network's wording as people see it, never an earlier save: the save counter is `revision`, and a draft's words are in `draft_texts`.
- **Plain words for users:** UI and email text, and API and MCP answers, follow `docs/ui-copy.md`. Never show internal terms, error codes or a network's raw error text.
- **A slice follows `docs/slice-recipe.md`, in its order:** design for the person, not the slice (everything people expect, the small extras built now, fewest clicks); check a screen the way a person uses it and read its words on the screen; run the reviews and the copy pass unasked and judge each finding; show the founder a screen only once its reviews are quiet (a public page's wireframes and previews come earlier, `docs/site-guide.md`); measure speed, never assume it.
- **Postiz** is a source of ideas and behaviour. All code here is written fresh. Never copy its code.
- **Connected pieces:** before building a feature, list what else it touches (landing page, public docs, self-host guide, MCP server, a listing), and bring the list to the founder to approve. Build nothing connected until approved. If there are none, say "no connected pieces".

## Branches and deploys

- **`dev`** is the default branch. Every pull request targets `dev` and is squash-merged, so `dev` gets one commit per pull request, titled by it.
- **`dev` is live.** A merge into `dev` deploys within minutes to app.builtiz.com (the app; sign-ups off) and builtiz.com (the public pages; open to everyone). Before merging anything that shows on a public page or collects a person's data, check it against what is live: the pages that exist, the networks that are open, and whether a privacy page covers the data.
- **`main`** holds the skeleton until v1 is ready. At launch, a release pull request from `dev` into `main` is merged with a merge commit (never squash or rebase, so the two keep one history), and Render and Vercel move to `main`. Every later release is the same kind of pull request.
- Nobody pushes to `dev` or `main` directly. Both need green CI. GitHub's branch protection enforces this on `dev` since 14 Dec 2026, now that the repo is public.

## Public on GitHub

This repo is public since 14 Dec 2026 (the founder's call) and keeps its history (decided 30 Dec 2026), so everything written here is public at once. The full rules are in `docs/public-repo.md`; these three hold for every commit:

- **Never on GitHub:** secrets or keys; account, billing or vendor details; legal notes; personal details about the founder; user data; links to private documents.
- **Commits carry GitHub's noreply address,** never a personal one. A machine's git setting may hold a personal address, so pass the noreply one on each commit and check `git log --format='%ae %ce' origin/dev..HEAD` before every push.
- **Pull requests** target `dev`, follow `.github/pull_request_template.md`, open as a draft, and are marked ready when CI is green.

## Standing rules

- **Secrets** live in 1Password. Refer to them by item name. Never commit a key; `.env` is ignored. A key from an outside service: create its empty item yourself (`op item create`, notes saying which value goes where), the founder pastes the values, and check both fields are filled (set or empty, never the value) before use.
- **The founder's hands:** passwords, cards, sign-ups, legal attestations, permission grants, and his approval of each public post. Everything else is yours: ask him only for the smallest step that unblocks you, and take it from there.
- **Decisions and questions for the founder** are asked once, in one numbered batch of up to five after the day's research, each recorded as its own Register row before anything is built on it. Each gives: the question and why it needs him; what the research found, with sources; every real option with pros, cons and cost; one recommendation with the reason and what would change it; a confidence percentage. Ask once.
- **Fable advises and reviews:** the advisor is Fable in every session here, parallel ones included (`advisorModel` in `.claude/settings.json`; do not change it). Every advice, audit and review agent is started with model `fable`; the `plan-reviewer`, `code-reviewer` and `site-auditor` agents in `.claude/agents/` are set to it.
- **Names are yours:** pick table, column and route names from the naming rules and record them in the brief; do not ask the founder to approve them.
- **Blocked by a rule:** do not work around it and do not quietly settle for less. Write an exception request (what is blocked, by which rule, what you would do instead, what it gains, what it risks) and carry on with other work.

## What runs without asking

- **`.claude/settings.json` holds the rules** (the founder, 13 Dec): reading, the build loop, git and draft pull requests on the session's own branch, read-only MCP tools, and browsing in Claude in Chrome and the browser pane run without a prompt. Deletes that cannot be undone (recursive `rm`, branch, tag, stash and database drops, force pushes, hard resets), merges and production commands ask the founder each time, and a step no rule names goes to the app's own check; `.env` files, `op read` (use `op run`, which keeps a key off the screen) and pushes to `dev` or `main` are refused. A rule the work needs beyond these is an exception request (above).
- **Browsing keeps its guard rails:** never type a secret (place the cursor; he pastes); take no screenshot and read no page text while a field shows a secret; get his "yes" before any final Save, Create, Merge, Publish, purchase, send or delete on a site. Steps that only read, look up or prove a domain is ours (a DNS check, a status page, a domain Verify button) go ahead without asking him; sign-up, identity or payment checks and anything on the list before stay his.

## How to talk to the founder

- Start every reply with a TLDR of one to three short lines; keep the rest short and precise, in plain words with no jargon; code, commands and numbers stay exact.
- **When a long piece of work ends, or when the founder asks,** close with a summary of three parts, each in at most three short lines: the goal (what he asked for), the outcome (what is done and proven, what is fixed, what is left), and what needs his hands.
- Work outside the repo (hosting, DNS, sign-in apps, email, merges) takes the hybrid route (Register, 9 Dec): the coordinator changes settings through each provider's API, from the founder's Mac, with keys read by the 1Password CLI and never printed. Clicks, sign-ups, passwords and approvals stay with the founder, by hand or through Claude in Chrome, with one complete prompt that stands on its own: the addresses, the 1Password item names, what to check and what to report. It keeps the browser's guard rails ("What runs without asking"). Save the prompt in the session's notes folder too.
- For every change, say in one line what it means for a user, and never drop a risk or cost that bears on a decision.
- When a change can be seen, leave it running and give the links: the web app, the API, and the database viewer (`pnpm db:studio`). Use a demo database of its own, never the one tests run on.
