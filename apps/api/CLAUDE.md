# The API and the worker

This file loads when you work in `apps/api`.

- **Tests run against real Postgres and empty the tables they use.** Give them a database of their own (`DATABASE_URL`), never one someone is trying the app on.
- **An answer has its own written shape,** never a table row. Shapes the web app reads live in `packages/contracts`, and the web app checks every answer against them.
- **Every query takes the account as a parameter.** An id that is not the account's answers "not found", the same as a missing one. `currentAccount()` in `src/account.ts` is the one place that says who is asking.
- **Refusals are plain sentences** (`docs/ui-copy.md`): what happened, whether anything was saved or posted, and what to send. Odd input (a NUL character, a broken page mark, a body that is not JSON) gets a sentence too, never the framework's text.
- **A request that can be sent twice must be safe twice:** the caller chooses the id, or the change names the revision it is made on.
- **The publishing engine is its own lane:** `posts`, the publisher, the worker, the sweeper and `packages/queue`. A slice does not change them without saying so in its brief.
