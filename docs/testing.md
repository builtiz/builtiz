# Testing and regressions

As of 16 Dec 2026. How Builtiz keeps what works working while many sessions merge into `dev` before launch (Show HN the week of 11 Jan 2027, sign-ups the week of 1 Feb 2027). Decided by the founder on 13 Dec 2026 (Register, 13 Dec). `CLAUDE.md` points here.

`dev` is live: a merge deploys to app.builtiz.com and builtiz.com within minutes. So a regression found after a merge is already in front of people. The layers below catch it at the cheapest point.

## The layers, in the order a change meets them

| Layer | When | What it catches | Where |
|---|---|---|---|
| Checks before push | Every push, in the session | Type errors, build breaks, a failing test, words that break `docs/ui-copy.md`, a public-page picture older than its sources, an action or image not pinned | `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm check:copy`, `pnpm check:captures`, `pnpm check:pins` |
| CI on the pull request | Every push to a pull request | The same, on a clean machine with real Postgres; browser tests on a production build; the founder's name; secrets in history; the Docker image | `.github/workflows/ci.yml`: jobs `check`, `api-tests` (the API's tests in four parts at once, each on its own machine and database, split by each file's measured time in `apps/api/test/durations.json`; when one part runs much longer than the others, run `node scripts/api-test-durations.mjs <run id>` and commit the file), `e2e`, `names`, `secrets`, `image`. A pull request that changes only `.md` files skips `api-tests`, `e2e` and `image` (`changes` decides from the pull request's file list, old names of renamed files included; a push to `dev`, or any failure in `changes`, runs everything) |
| Independent review | Once per pull request, before the founder is asked to merge | What the author's own checks missed | A fresh Fable reviewer that has not seen the author's reasoning; findings judged, not just applied (`docs/slice-recipe.md`, step 8) |
| One merge at a time | Each merge | Two pull requests green alone, broken together | Rule 1 below |
| After-deploy check | Each push to `dev` (the web app), and each deploy Render reports (the API and the workers) | A deploy that failed, did not happen, or runs the wrong commit; posting stopped after a deploy | Rule 2 below |
| Regression walk | Weekly, and before each launch step | A main path that no test covers, broken on the live app | Rule 4 below |
| Gates before sign-ups | Once, before sign-ups open | Load, a long run, a restore | Rule 5 below |

The browser tests (`apps/e2e`) ran 25 tests on `dev` at 0107257: every app screen opens signed in, sends nothing to PostHog and has no accessibility violations; the public pages' bar on a phone; error reports carry no person's words; a post paused after a restore. With plans on (`*.billing.ts`, added by #153): `scripts/run.mjs` starts the API again with the first account on Free and runs them after the others; the first walks a post put back by Undo into a month that filled, held with its reason, then scheduled by a time in the next month. They do not yet walk a person's main paths (write, schedule, Change time, Move to drafts, Undo, connect a network). Rule 3 adds those slice by slice; the ones for paths already built are a follow-up of their own (Task Board).

## Rule 1: one merge at a time, each on a head level with `dev`

Pull requests merge one at a time, on the founder's yes; the coordinator brings each one and makes these true first:

1. The pull request is brought level with `dev` as it is now (`dev` merged into it, or a rebase), and CI passes on that head. "Mergeable" plus an older green run proves nothing about the combination (`docs/parallel-sessions.md`).
2. The after-deploy check of the previous merge is green (rule 2). A red one is looked at before anything else merges.

## Rule 2: after each merge, production runs it and is healthy

`.github/workflows/after-deploy.yml` calls `scripts/check-deploy.mjs` in two parts, because the two hosts deploy apart. Vercel builds the web app at once, so the `web` job checks it on every push to `dev`. Render is set to deploy a merge only after every check on its commit has passed (`autoDeployTrigger: checksPass` in `render.yaml`), so the `image` job starts when Render itself reports a deploy of the commit as finished or failed (GitHub's `deployment_status`), never on the push: a check that waited on the push for Render would be a check Render waits for. When CI goes red on `dev`, Render deploys nothing and the `image` job does not run: CI's red run is the signal. When a later merge changed the same part, the older run ends with a sentence and the newer one checks production. A merge deploys a part only when it changes a file that part is built from (`docs/architecture.md`, "Hosting"), so the check first works out, from `dev`'s history and the same list of files, the commit each part should run: the newest one, at or before the pushed commit, that changed its files. After a docs-only merge that is an older commit for every part, and the check passes without a new deploy. It waits up to 20 minutes, then passes only if all of these hold:

- Render reported a successful deploy of the image's commit for the API, the worker and the video worker (GitHub's deployments).
- The API answers that commit at `/api/healthz`, directly and through app.builtiz.com.
- The web app answers its commit (`x-builtiz-web-commit`), and builtiz.com is served by the same Vercel deployment (the page's deployment id matches app.builtiz.com's).
- A part deployed anyway from a later commit that changed none of its files passes too (Vercel builds when it cannot tell what changed): it holds the same code.
- The API's `/api/status` says posting works, read at least 4 minutes after Render reported the new worker live. `/api/status` calls posting stopped only after 2 minutes without a heartbeat, so an earlier read could still see the old worker's; that Render stops the old worker by then is not verified, hence the extra 2 minutes.

Anything it cannot see is a failure, never a pass: a missing commit, header, deployment id or deploy record keeps it red. A deploy Render reports as failed ends it at once. The API's own address comes from Render's deploy record, so no file names it. For the web app a newer push cancels an older run; the newer one covers both.

The coordinator can run the same check from a Mac: `GITHUB_TOKEN=$(gh auth token) node scripts/check-deploy.mjs <commit>`.

Its limits. A new worker that crashes and restarts in a loop writes a heartbeat at each start, so `/api/status` can stay ok; Sentry's error reports are what show it. builtiz.com is tied to the commit through the deployment id it shares with app.builtiz.com, read in the same round as the web app's commit, not by a commit of its own. Render waits for every check on a merged commit, so every workflow's triggers are listed in `scripts/deploy-paths.test.mjs` with the reason each is safe; a new workflow or trigger fails that test until it is listed. A deploy Render never starts (CI green, nothing deployed) starts no `image` run, so nothing goes red for it: the coordinator's own run of the check before the next merge (below) is what shows it. The web app can run ahead of the API: Vercel deploys within minutes and does not wait for CI, Render after CI, about 5 minutes later, and not at all while CI is red on `dev`; a web change that needs a new API route or column is broken for that window. If CI on a merge stays red and the next merge changes no image file, the first merge's image change is deployed by nobody: fix CI, or deploy by hand. Not yet seen on the hosted copy: that Render takes the setting from `render.yaml`, that it deploys once CI is green, and that Vercel's status on the commit (a success also when its build is skipped) does not hold it back. At launch, when Render and Vercel move to `main`, the workflow's branch moves with them.

## Rule 3: each slice adds browser tests for its main paths

A slice's pull request adds Playwright tests (`apps/e2e`) for the main paths a person takes through what it builds: the happy path, and the one failure the person is most likely to meet. They run on the production build in CI, like the rest. The rule is step 5 of `docs/slice-recipe.md`.

## Rule 4: the regression walk, watched by the founder

In place of the founder testing by hand, Claude in Chrome walks the main paths on the live app with the founder's own and test accounts, and the founder watches. The prompt is `docs/regression-walk.md`; it names no account. The founder's copy, with the accounts filled in, sits with his platform steps.

- **When:** weekly; in the week before Show HN (week of 11 Jan 2027); in the week before sign-ups open (week of 1 Feb 2027).
- **What it reports:** pass or fail per path, with the words it saw on screen.
- **Guard rails** (`CLAUDE.md`, "How to talk to the founder"): it never types a secret, reads no page and takes no screenshot while a field shows one, asks the founder's yes before any final Save, Create, Schedule, Post now, Publish, Delete, Disconnect or Pay, and posts nothing in public without his yes for that post.
- **A failed path** becomes a Task Board card and, where it can be, a browser test that fails until it is fixed.

## Rule 5: gates before sign-ups (unchanged)

Before sign-ups open: the 24-hour soak on the hosted setup (`docs/load-test.md`), the first restore drill on the hosted copy (`docs/backup-and-restore.md`), and the load test's scenarios passing on the build that opens.

## Flaky tests

A test that fails now and then because of time or order is fixed, never retried. No retries in Playwright or Vitest, no "run it again until green". Until it is fixed it is listed here with its owner, and a red run from it is still looked at, not waved through.

| Test | Where | Owner |
|---|---|---|
| "the one-off fill meets a post's row held for a moment: its settle is tried again at once, never left for a second run that would skip it" | `apps/api/test/billing-webhook.test.ts` | The billing session |
| "when the search fails, no list shows and the keys stay the words'" (failed once on 14 Dec in CI run 49283314446, attempt 1: its wait for the search's answer ran past 60 s; the rerun passed) | `apps/e2e/tests/rich-words.spec.ts` | The composer session (names, tags, bold and italic, #167) |

Fixed (13 and 14 Dec 2026), and what each taught:

- "a post with two images goes out once; Threads fetched each…" (`apps/api/test/threads-images.test.ts`, 2 of 3 CI runs on 14 Dec): the connector makes a carousel's items at once, so the stand-in's fetches arrive in either order, and the test read the first as image 1. A test finds each of several things done at once by its name, never by its place in a list.
- "answers the listed servers that have a limit…" (`apps/api/test/tools.test.ts`): the background read the call starts could save before the answer was read. A test that checks the state before a background step holds that step until it has looked.
- "a send still at the network when the check held the post…" (`apps/api/test/restore-settle.test.ts`, 2 of 50 runs): a post made due at the database's "now" read as not yet due to the claim a moment later: `publish_at` keeps milliseconds and Postgres rounds, so half of all "now"s are stored up to half a millisecond ahead. A post a test claims at once is due a second ago.

## Not decided

- **Feature cut-off before launch:** not set. To be weighed nearer launch.
