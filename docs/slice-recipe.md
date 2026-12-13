# Building a slice: the order

Read this before starting a slice. `CLAUDE.md` points here.

Slice 1 took about ten rounds with the founder. Almost every round was a step below done late, or after the screen was already shown. Do them in this order, and do not show the founder a screen before step 8.

Keep a slice thin, but whole. Thin means one job for a person, with nothing unrelated carried along; it never means the smallest version of that job. If it needs a new base that other slices will share (a shared component, a change to how the API reads requests), that is a pull request of its own, first. Slice 1 carried the whole web base and grew to about 10,000 lines. A library that only this feature uses (a calendar for the calendar) comes with the feature.

1. **Brief.** Half a page in the pull request: what a person can do when it is done, its states and failures, its words, what later slices add to the same screen, and connected pieces.
2. **Data in plain words, before any code.** List every new table and column with one line on what it holds, and the API's names for the same things. Pick the names from the naming rules (`packages/db/CLAUDE.md`, and "One word per idea" in `CLAUDE.md`) and record them in the brief; the founder does not approve names. A name costs nothing to change here and a migration later. (Slice 1's first table name read as "save history" and was renamed after he opened the database.)
3. **Decisions, asked once.** Everything only the founder can decide, each with a recommendation, in one batch before building. On slice 1 these came up one at a time and late: Undo or a question on delete, a keyboard shortcut, keeping a history of edits, a dark look, what the side menu holds.
4. **Study and stress** (rules 1 to 3 in `apps/web/CLAUDE.md`), then choose the patterns. Research it again first: the networks' and vendors' current docs, how competitors behave, the failure cases; the design docs are a starting point, and research that proves them wrong fixes them. Read our own saved boards (the design direction, the journeys and the teardown, reached from the Hub) and say where the design follows them and where it does not. On Schedule and approve the screens were designed without them, and the founder had to ask.
   - **Search for what fits the slice:** skills, libraries and guides on GitHub and the web. Pick by stars, recent maintenance, licence (it must fit AGPL-3.0), reputation and reviews, never at random. Scan a third-party skill with SkillSpector (a dev-only tool, decided 2 Dec) before installing it; until SkillSpector is installed, read every file of the skill, scripts and hooks included, and install none that ships hooks or asks for keys. Use what you find as a reference, never as a rule: our docs win. Record in the brief what was used and why, and what was skipped and why.
   - **A public page shows previews before code** (`docs/site-guide.md`, "Previews before code"): a new kind of page starts with wireframes, two or three options, and the founder picks one before any code; every page change ends with full-page screenshots at 375 and 1280 px in a private Artifact and the preview link. These are the one exception to "no screen before step 8".
5. **Build, tests first:** the database and API, then any rule that protects a person's work as plain code with tests, then the screen from the shared components. The pull request adds browser tests (`apps/e2e`) for the slice's main person paths: the happy path, and the failure a person is most likely to meet (`docs/testing.md`, rule 3).
6. **Measure** (rule 8 there) on thousands of rows and a production build.
7. **Use it yourself** (rule 7 there): every path, wide and narrow, with the keyboard only, with a failed save and a failed load. With real input: a real pointer drag, real clicks, real typing. A scripted event or a builder agent's report is not a check; what was only scripted goes under "not checked".
8. **Reviews until quiet** (rule 9 there). A finding is something to judge, not a task: check on the real screen that the problem is real for the person and that the suggested fix is the right one. Often the finding is right and its fix is wrong; prefer removing a step to explaining it. Say in the report which findings were accepted, rejected or fixed another way. Run the three audits and a critical review of the whole pull request, docs and commit list included. Fix, then run the critical review again. Stop when a review returns no must-fix. Slice 1 needed four; each found real defects the author's own check missed. Run these without being asked, each as a read-only agent: the impeccable critique, the UX, design and frontend audits (`audit-suite`), an accessibility review, an independent code review, and a copy pass (`design:ux-copy` against `docs/ui-copy.md`) over every sentence the slice shows.
9. **Before it is marked ready: ask what else is worth doing now.** With the whole context in hand, name any enhancement that shortens the person's path, removes friction or adds value they would pay for (Schedule and approve gained Post now, Write another, Cmd+Enter and a list that lands on Scheduled this way). Recommend, do not pad: nothing is added for its own sake. Bring them to the founder as one batch, then build the approved ones through steps 5 to 8 again.
10. **Leave the records current before the merge, not after.** In the same pull request: `docs/PROGRESS.md` (the row and the "Next" list), `docs/architecture.md`, the Task Board card, and the Decision Register rows, plus the doc hygiene step in `CLAUDE.md` ("Every session", step 6). A merge that leaves any of them saying "open" or "in progress" is not finished. (Schedule and approve merged with PROGRESS and the card still stale.)
11. **Hand over running.** A demo database of its own with realistic data and at least 100 rows; the web app, the API and the table viewer up; the links; five things to try; and the three lists (proven by a test, checked by hand, not checked).

## One session per phase

A slice runs as four sessions, not one: **research and brief** (steps 1 to 4, up to the founder's answers), **build** (steps 5 to 7), **reviews** (step 8, with the fixes), and **wrap-up** (steps 9 to 11). Every step of a session re-reads all of it, so one long session costs more with each step: on Connect LinkedIn a single session re-read about 190 million tokens over 397 steps, from a context that grew past 800,000 tokens.

- **At the end of each phase, write a hand-over note** in the session's notes folder: what is done and proven, the decisions, the branch and pull request, what is left, and the files that matter. Write it so a new session needs nothing else.
- **Then start the next phase as a new session** with a fresh context and a brief that points at the note. When the founder has said "each phase in its own session" for the slice, start it; otherwise propose it.
- **Inside a session:** batch commands into one call; print only failures and counts from tests and builds (`| tail`); read a long file by its parts; give a noisy read (a whole diff, many files) to a subagent and keep its conclusion; a later review round reads only the fix, not the whole pull request again.

## Token log

Until 1 Dec 2026 every session logs its token use, and the founder then decides whether the log goes on. The log is the "Builtiz Token Log" artifact; its link is in Claude's project memory.

- **Before a session closes,** run `node scripts/session-tokens.mjs` in its folder. Add one row to the log's sessions with its numbers: steps, minutes, tokens re-read, context at the start, median and largest, compactions, agents, and tool outputs over 20,000 characters. Say in a sentence where the tokens went, which change from the plan the session tried, and what that change did.
- **At the start of a session,** read the log's plan and try the changes marked "trying". After each session, mark a change "kept" or "dropped" once its numbers show the effect, and add a new one when the numbers point at a cost the plan does not cover.
- **The product comes first.** A change is dropped if it skips a check, a review or a test this recipe asks for, or if a defect gets through that the old way caught. Tokens are saved by carrying less, never by checking less.

## Design for the person, not the slice

Building is fast; a person's time is not. Before the brief, and again before asking the founder anything:

- **Walk the journey.** Write down the jobs a person comes to do, and count the clicks for each, today and in the design. Cut clicks first: a sensible default the person can change beats a form they must fill.
- **Build what people expect of the thing.** A calendar has Day, Week and Month views, a click on an empty time to fill it, and dragging to move. Ship what every product in the category has, from the screen study, in the same slice. Do not offer a smaller version to keep the pull request small, and do not split the expected parts into later slices.
- **Then look for more value.** After the expected parts, list what would save the person more time or worry, and build each one that is feasible now. Put the rest in the brief as "later", with the reason.
- **Build the small things now, without asking.** When something clearly makes the feature better for the person and is small beside the slice (an emoji button, a keyboard shortcut, a helpful default), build it in that slice and name it in the pull request. Do not offer it as "later" or bring it as a question: coming back costs a new session, its tokens and a list of what was left, and once the product is built the work is demos and marketing. A new dependency is still named with its licence; cost, risk or a product stance still go to the founder (Register 13 Dec, 50).
- **Every action answers.** A press, a drag or a drop that changes nothing says why in one sentence. Silence reads as "it is broken".
- **Opening one thing never loses the place it was opened from.** A post opens over the Calendar; the menu returns to where the person was.
- **What matters is in view.** A date and a time are fields on the screen, not a default behind a second button. Count controls as well as clicks.
- **Remove a step before explaining it.** If a sentence has to teach how Builtiz stores things ("move it to drafts to schedule it again"), the flow is wrong: give the person the button that does it ("Schedule again").
- **Recommend as if it were yours to choose.** Lead with the design you would pick for the user, not the safest for the slice. Say the real cost (review rounds, tests, measured time) in one line beside it.

## Where the traps are

Traps already hit are written next to the code they are about, and load when you work there: `apps/web/CLAUDE.md` (screens and the browser), `packages/db/CLAUDE.md` (tables, indexes, migrations), `apps/api/CLAUDE.md` (routes and tests).
