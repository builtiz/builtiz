# Building a slice: the order

Read this before starting a slice. `CLAUDE.md` points here.

Slice 1 took about ten rounds with Chintan. Almost every round was a step below done late, or after the screen was already shown. Do them in this order, and do not show Chintan a screen before step 8.

1. **Brief.** Half a page in the pull request: what a person can do when it is done, its states and failures, its words, what later slices add to the same screen, and connected pieces.
2. **Data in plain words, before any code.** List every new table and column with one line on what it holds, and the API's names for the same things. Chintan reads the list and says yes. A name costs nothing to change here and a migration later. (Slice 1's first table name read as "save history" and was renamed after he opened the database.)
3. **Decisions, asked once.** Everything only Chintan can decide, each with a recommendation, in one batch before building. On slice 1 these came up one at a time and late: Undo or a question on delete, a keyboard shortcut, keeping a history of edits, a dark look, what the side menu holds.
4. **Study and stress** (rules 1 to 3 in `apps/web/CLAUDE.md`), then choose the patterns.
5. **Build, tests first:** the database and API, then any rule that protects a person's work as plain code with tests, then the screen from the shared components.
6. **Measure** (rule 8 there) on thousands of rows and a production build.
7. **Use it yourself** (rule 7 there): every path, wide and narrow, with the keyboard only, with a failed save and a failed load.
8. **Reviews until quiet** (rule 9 there). Run the three audits and a critical review of the whole pull request, docs and commit list included. Fix, then run the critical review again. Stop when a review returns no must-fix. Slice 1 needed four; each found real defects the author's own check missed.
9. **Hand over running.** A demo database of its own with realistic data and at least 100 rows; the web app, the API and the table viewer up; the links; five things to try; and the three lists (proven by a test, checked by hand, not checked).

Keep a slice thin. If it needs a new base (a library, a shared component, a change to how the API reads requests), that is a pull request of its own, first. Slice 1 carried the whole web base and grew to about 10,000 lines.


## Before building: research

The design docs are a starting point, not a spec. Before building a screen or a feature, research it again: the network's and the vendors' current docs, how competitors behave, the failure cases, and the words people see. Fix the design docs where the research proves them wrong.

## Where the traps are

Traps already hit are written next to the code they are about, and load when you work there: `apps/web/CLAUDE.md` (screens and the browser), `packages/db/CLAUDE.md` (tables, indexes, migrations), `apps/api/CLAUDE.md` (routes and tests).
