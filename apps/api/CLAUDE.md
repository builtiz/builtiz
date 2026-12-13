# The API and the worker

This file loads when you work in `apps/api`.

- **Tests run against real Postgres and empty the tables they use.** Give them a database of their own (`DATABASE_URL`), never one someone is trying the app on.
- **An answer has its own written shape,** never a table row. Shapes the web app reads live in `packages/contracts`, and the web app checks every answer against them.
- **Every query takes the account as a parameter.** An id that is not the account's answers "not found", the same as a missing one. `currentAccount(request)` in `src/account.ts` is the one place that says who is asking. A new route is closed by default: `SignedInGuard` refuses it without a signed-in person unless it is added to `OPEN_PATHS`, which needs a reason in the pull request.
- **Refusals are plain sentences** (`docs/ui-copy.md`): what happened, whether anything was saved or posted, and what to send. Odd input (a NUL character, a broken page mark, a body that is not JSON) gets a sentence too, never the framework's text.
- **A request that can be sent twice must be safe twice:** the caller chooses the id, or the change names the revision it is made on.
- **A test signs in like a browser.** `testApp()` in `test/helpers.ts` builds the API with sign-ups open and email kept in memory; `api.person()` answers a signed-in person with their own cookie. A second person is how a test proves one account cannot reach another's rows.
- **The sign-in library is not asked what it does: it is tested.** Better Auth turns its cross-site check off under a test runner unless told otherwise, and answers a refused sign-up like a new one. Both were found by tests, not docs.
- **The publishing engine is its own lane:** `posts`, the publisher, the worker, the sweeper and `packages/queue`. A slice does not change them without saying so in its brief.
- **A time a person is promised comes from the database's clock,** not the server's or the browser's (`clock_timestamp()` for "in 15 seconds", `now()` for "is it due"). Post now's Undo window was shorter than promised when a server clock ran ahead; found in review, now a test.
- **A test never depends on the hour it runs.** Give it the time (a fixed "now"), and add a case just before each boundary the code has: midnight UTC, the end of a day or month. A LinkedIn test that expected a wait of over 5 minutes failed at 23:56 UTC, because LinkedIn's retry is the next 00:01 UTC.
- **An environment value is named from the code that reads it** (`src/networks/networks.ts`), never from memory, in docs, Render and prompts: X's posting app is `X_POSTING_CLIENT_ID`, while `X_CLIENT_ID` is Sign in with X (a wrong name reached PROGRESS on 29 Nov).
- **A change that can race another is a conditional update or a row lock,** and each has a test that makes the race happen (delete against schedule, Undo against the claim). Reading first and writing after is the bug.
- **A new reason for `on_hold` leaks wherever an older one is excepted.** Search `needs_plan` and `on_hold` before adding one: a reconnect sends every hold it is not told to leave, and the web app's `heldPastItsTime` and `needsYou` decide its button (a reconnect would have sent a post Builtiz paused after a restore; a test now holds it).
