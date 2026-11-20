# Builtiz

Builtiz is the marketing platform for solo builders: it drafts posts in the builder's voice, shapes them for X, LinkedIn and Bluesky, and publishes them on schedule. Chintan is the solo founder and the first user. This repo holds the product code. The working log and decisions live in `builtiz/ops` and the claude.ai Project "Social Message Scheduling".

## Every session

1. **Start:** read `docs/PROGRESS.md` (what is built, what is next) and `docs/architecture.md` (how the pieces fit).
2. **Decisions:** the Decision Register is the authority and wins every conflict: https://claude.ai/artifact/USS5XXCi3AwN7accdjqx7Y. Entry point: the Hub, https://claude.ai/artifact/CzyFwywqDkeT2n8EiXmeJQ. If you cannot open them, work from `docs/PROGRESS.md` and ask Chintan for any decision it does not record.
3. **End:** update `docs/PROGRESS.md` with what changed and what comes next. When code changes something `docs/architecture.md` states, fix it in the same commit.

## Commands

Node 22 and pnpm 10 (`corepack enable`). Local Postgres: `docker compose up -d`, then `cp .env.example .env`.

- `pnpm install`, `pnpm build`, `pnpm typecheck`, `pnpm test` (tests need `DATABASE_URL`).
- `pnpm test` also runs the web app's tests, which need no database.
- **Tests empty the tables they use.** Never run them on a database someone is trying the app on: give tests their own database, and the running app another.
- `pnpm check:copy` checks the words people see against `docs/ui-copy.md`.
- `pnpm db:generate` after changing `packages/db/src/schema.ts`; commit the generated migration.
- `pnpm db:migrate` applies migrations (needs a build first).
- `pnpm db:studio` opens a viewer for the tables of the database `DATABASE_URL` names. If its port is taken, run `pnpm --filter @builtiz/db exec drizzle-kit studio --port <another>`.

## Code rules

- **Green before push:** `pnpm typecheck`, `pnpm build`, `pnpm test` and `pnpm check:copy` pass locally. CI runs the same and builds the Docker image.
- **Test first** for publishing, scheduling, auth and billing. Tests run against real Postgres, never mocks of it.
- **Exactly once:** a post goes out once or is marked failed, never twice. Publishing claims a post with a conditional status update before calling a network; keep that claim, and add a test for any new path to a network.
- **Queue behind one module:** only `packages/queue` imports pg-boss. Everything else calls its functions.
- **One region:** API, worker and database run in the same region. The worker connects to Postgres directly; the API uses the pooler. Browsers upload media straight to object storage.
- **Stack:** decided 18 Nov 2026; the register row and Blueprint section 3 hold it. Ask before adding a framework, a dependency or a service that is not in it. The web app's base (20 Nov: Tailwind, shadcn/ui on Radix, Lexical) is in `docs/design-system.md`; inside the web app, use a maintained library before building a piece by hand, check its licence fits AGPL-3.0, and name it in the pull request.
- **One product, one look:** every screen is built from the shared components and tokens in `docs/design-system.md`. A screen never writes its own colors or button styles; a missing piece is added there first.
- **One word per idea, in code too.** A thing has one name in the database, the API, the code and the docs; check the names already in use before adding one. "Version" means a network's wording as people see it ("the short version"), never an earlier save: the save counter is `revision`, and the table of a draft's words is `draft_texts`. Name a table or column for what it holds, so a person reading the database understands it without the code.
- **Plain words for users:** UI and email text, and API and MCP answers, follow `docs/ui-copy.md`: plain English for a busy reader with English as a second language, in its glossary words. Never show internal terms, error codes or a network's raw error text.
- **Postiz** is a source of ideas and behaviour. All code here is written fresh. Never copy its code.
- **Deep dive before building:** the design docs are a starting point, not a spec. Before building any screen or feature, research it again: the network's and vendors' current docs, how competitors behave, the failure cases, the words users see, and the completeness checklist. Write a short brief (what it does, its states and failures, its text, its tests, its connected pieces), bring Chintan the open questions, then build one component at a time, each with its tests. Fix the design docs where the deep dive proves them wrong.
- **Connected pieces:** before building a feature, list what else it touches (landing page, public docs, self-host guide, MCP server, a listing), and bring the list to Chintan to approve. Build nothing connected until approved. If there are none, say "no connected pieces".

## Building a slice: the order

Slice 1 took about ten rounds with Chintan. Almost every round was a step below done late, or after the screen was already shown. Do them in this order, and do not show Chintan a screen before step 8.

1. **Brief.** Half a page in the pull request: what a person can do when it is done, its states and failures, its words, what later slices add to the same screen, and connected pieces.
2. **Data in plain words, before any code.** List every new table and column with one line on what it holds, and the API's names for the same things. Chintan reads the list and says yes. A name costs nothing to change here and a migration later. (Slice 1's first table name read as "save history" and was renamed after he opened the database.)
3. **Decisions, asked once.** Everything only Chintan can decide, each with a recommendation, in one batch before building. On slice 1 these came up one at a time and late: Undo or a question on delete, a keyboard shortcut, keeping a history of edits, a dark look, what the side menu holds.
4. **Study and stress** (rules 1 to 3 under "Building a screen"), then choose the patterns.
5. **Build, tests first:** the database and API, then any rule that protects a person's work as plain code with tests, then the screen from the shared components.
6. **Measure** (rule 8) on thousands of rows and a production build.
7. **Use it yourself** (rule 7): every path, wide and narrow, with the keyboard only, with a failed save and a failed load.
8. **Reviews until quiet** (rule 9). Run the three audits and a critical review of the whole pull request, docs and commit list included. Fix, then run the critical review again. Stop when a review returns no must-fix. Slice 1 needed four; each found real defects the author's own check missed.
9. **Hand over running.** A demo database of its own with realistic data and at least 100 rows; the web app, the API and the table viewer up; the links; five things to try; and the three lists (proven by a test, checked by hand, not checked).

Keep a slice thin. If it needs a new base (a library, a shared component, a change to how the API reads requests), that is a pull request of its own, first. Slice 1 carried the whole web base and grew to about 10,000 lines.

### Traps already hit

- **An index is not used for sorting unless its order matches the query's.** Drizzle's `.desc()` on an index writes `NULLS LAST`; a plain `ORDER BY … DESC` means `NULLS FIRST`. Check with `EXPLAIN` on thousands of rows.
- **A migration may be made again only before it is merged.** After that, every change is a new migration. Local databases that ran an earlier form must be recreated.
- **Row-level security with no policy lets only the table's owner in.** The app must connect as the role that ran the migrations.
- **Anything kept in the browser belongs to an account:** local storage keys, and lists or drafts held in memory. List them in `docs/architecture.md` for sign-in.
- **`history.replaceState` changes the address, not the screen.** Next.js keeps the old route's component; going back or to the same route again reuses it.
- **A text field must not be typable before its code has loaded.** Show a stand-in that cannot be typed in.
- **A shortcut that is one letter, or a letter with Alt or Option, takes a key away from someone.** None without a setting to change it.
- **`pnpm check:copy` reads only text written in JSX and in API exceptions.** Words in toasts, in template strings and in plain `.ts` files are yours to check.
- **Adding the styling pipeline or a new package while `next dev` runs** can loop reloads; restart the dev server.
- **`pnpm dlx shadcn@latest add …` can wait for an answer;** run it with `</dev/null`.

## Building a screen

Each rule here is a mistake already made once on slice 1. "Building a slice" above says when each one is done; say in the pull request what was done for each.

1. **Study before you design.** Look at 10 or more screens of the best products for the same job. Write down the patterns they share and build from those. Say plainly what you studied; never call one quick search research. Choosing libraries is not design.
2. **Look ahead.** List what later slices add to this screen, and check that all of it fits at 1280 pixels wide and at 375. Decide now where it will go.
3. **Stress it before you build it.** Picture it with 0 items (the first visit), 1, and 200; with very long text; with the keyboard only; on a phone; with a save or a load that fails. A first visit must never be an empty screen with nothing to do.
4. **The menu holds places, never the person's content.** The rest of how screens behave is in `docs/design-system.md`. A screen is built only from its components and tokens.
5. **Rules that protect a person's work live in plain code with tests,** not inside a component (`apps/web/lib/draft-saver.ts` is the model). A component only shows what that code says.
6. **Prefer Undo to a question.** If an action can be undone, do it at once and offer Undo. Ask first only when it truly cannot be undone.
7. **Look at it in a browser, wide and narrow,** and use every path yourself before saying it is done. In the report, keep three lists apart: proven by a test, checked by hand, not checked.
8. **Measure speed; do not assume it.** Every list and search query is checked with `EXPLAIN` on thousands of rows: it must walk an index and read only the rows it shows (an index whose sort order differs from the query's is not used for sorting). No request per keystroke, and no reading a whole list again after one change. The heaviest code of a screen loads after the page. Put the numbers in the pull request: query times, and the first JavaScript of each screen from a production build.
9. **Get other eyes on it.** After a large change to a screen, run the UX, design and frontend audits and one independent code review (a fresh agent, given the code and not your conclusions). Fix what they call must-fix before asking Chintan to look.

## Branches and deploys

- **`dev`** is the default branch. Every pull request targets `dev` and is squash-merged, so `dev` gets one commit per pull request, titled by it.
- **`dev` deploys to the private instance** (Render API and worker, Vercel web). Sign-ups are off; Chintan is the only user.
- **`main` is production.** It holds the skeleton until v1 is ready. At launch, a release pull request from `dev` into `main` is merged with a merge commit (never squash or rebase, so the two keep one history), and Render and Vercel move to `main`. Every later release is the same kind of pull request.
- Nobody pushes to `dev` or `main` directly. Both need green CI. GitHub enforces this from launch (its free plan protects public repos only); until then it is a rule.

## Public on GitHub

This repo goes public at launch with its full history: every branch, commit, pull request, review comment, issue and CI log. Write all of it so that nothing needs cleaning at launch.

- **Never on GitHub:** secrets or keys; account, billing or vendor-trial details; prices paid; legal notes; personal details about Chintan (employer, location, plans, other businesses); user data; links to private documents (claude.ai Projects and artifacts, the Decision Register). Those belong in the Project and the register. The `Co-Authored-By` and `Claude-Session` lines are fine: a session link opens only for its owner.
- **Decisions:** name them by date and what they say ("the 18 Nov stack decision: the queue lives in Postgres"), never by a private link.
- **Branch names:** `claude/<topic>` from sessions, otherwise the topic in plain words. No names of people or customers.
- **Commit address:** commits carry GitHub's noreply address (`<id>+<login>@users.noreply.github.com`), never a personal one. Git's own setting on a machine may hold a personal address, so pass the noreply one on each commit (`git -c user.email=<noreply address> commit …`, taking the address from `git log origin/dev -1 --format=%ae`), and check `git log --format='%ae %ce' origin/dev..HEAD` before every push.
- **Commits:** an imperative subject under 72 characters that says what changes ("Claim a post before calling the network"), and a body when the reason is not obvious.
- **Pull requests:** the title follows the commit rule, because it becomes the commit on `dev`. The body follows `.github/pull_request_template.md`: fill every section, delete its comments. Open as a draft; mark ready when CI is green.
- **Review comments and issues:** the same rules. Comment on the code, not the person.
- **CI logs** go public too: never print environment variables, connection strings or tokens.
- **Before launch:** a secret scan of the full history and a read of every commit message, pull request and issue, with what apps added to them: bot comments, commit statuses and deployments. A hosting app can write an account's name into those (Vercel's comments and statuses named its team address until 20 Nov). Fix what it finds before the repo goes public; if something cannot be fixed, Chintan decides whether to launch from a fresh repo instead.

## Standing rules

- **Public-safe:** every file, commit and pull request here will be public; the rules are in "Public on GitHub" above.
- **Secrets** live in 1Password. Refer to them by item name. Never commit a key; `.env` is ignored.
- **Chintan's hands:** passwords, cards, sign-ups, legal attestations and permission grants. Everything else is yours.
- **Public posts** each wait for Chintan's approval of that post.
- **Decisions** are brought to Chintan one at a time and recorded in the register before anything is built on them.
- **Questions for Chintan** are batched up to five, numbered, after research done that day: the question and why it needs him; what the research found, with sources; every real option with pros, cons and cost; one recommendation with the reason and what would change it; a confidence percentage. Ask once.
- **Blocked by a rule:** do not work around it and do not quietly settle for less. Write an exception request (what is blocked, by which rule, what you would do instead, what it gains, what it risks) and carry on with other work.

## How to talk to Chintan

- Start every reply with a TLDR of one to three short lines.
- Keep the rest short and precise. Plain words, no jargon.
- Do everything you can yourself. Ask Chintan only for what only he can do, and ask for the smallest step that unblocks you; take it from there.
- When he must act, give numbered steps anyone could follow: where to click, what to type, what he should see.
- For every change, say in one line what it means for a user.
- When a change can be seen, leave it running and give the links: the web app, the API, and the database viewer (`pnpm db:studio`). Use a demo database of its own, never the one tests run on.
- Never drop a risk or cost that bears on a decision; say it in one line.
- Code, commands and numbers stay exact.
