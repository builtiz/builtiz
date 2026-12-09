# Measurement: stress cases

As of 2 Dec 2026. Each case says what goes wrong, what the design does about it, and the test or check that guards it. Vendor facts are in `study.md`; names and parts are in `handover.md`.

## Private words leaking

| # | Case | What the design does | Guarded by |
|---|---|---|---|
| 1 | **Canary text leaks.** A person's words reach PostHog or Sentry, in an event, a click, an error, a breadcrumb or an address. | The server sends only catalogue events, whose fields are enums, numbers, booleans or our UUIDs. The app loads no PostHog code (question 4). Sentry gets no person data, no bodies, no error words from the server, and no click breadcrumbs (cases 4, 5). | **Server canary test** (part 3), on real Postgres with the fake transport. It puts `BUILTIZ-CANARY-<random>` in every text field: draft text, title, link, Mastodon address, saved-choice name. It then runs connect, schedule, publish (stand-in network), fail and hold. It asserts the fake transport received events and none holds the canary. **Browser canary test** (part 5). It types the canary in the composer, a title and a saved choice, and walks every route under `apps/web/app/(app)` and each Write filter; a route added later fails until listed. It intercepts every request to PostHog and Sentry. It asserts Sentry requests were seen and none holds the canary. |
| 2 | **Autocapture reads a contenteditable.** PostHog's autocapture records "changes on content with contenteditable" by default, and the composer is Lexical. | No PostHog code runs in the app, so there is no autocapture there. The site's autocapture is off (#59). | The browser canary test asserts that no request to PostHog leaves an app page. |
| 3 | **An assistant tool call carries draft text.** PostHog's MCP wrapper sends `$mcp_parameters` and `$mcp_response`. | The wrapper is not used. `assistant_tool_called` carries only enums and a duration bucket. | The server canary test calls each tool with the canary (assistant slice). |
| 4 | **A Sentry click breadcrumb names a draft.** Breadcrumbs describe the clicked element by its `aria-label`, and the drafts list puts a title there. | The browser's DOM breadcrumbs are off. `beforeBreadcrumb` drops `ui.*` and cuts query strings from navigation and fetch breadcrumbs. | A unit test feeds `beforeBreadcrumb` a click with the canary in its message. The browser canary test clicks a draft in the list. |
| 5 | **An error's words hold the text.** A database error can quote row values; a network refusal can quote the post. | On the API and worker, `beforeSend` replaces `exception.value` with the error's type and code. It drops `request.data`, `extra`, breadcrumb messages and bodies, and console breadcrumbs. `dataCollection` is set explicitly, since v11 collects user details and bodies by default. | A unit test puts the canary in `exception.value`, `request.data`, `extra`, a breadcrumb `message` and a console breadcrumb, and expects none to survive. |

## Counting wrong

| # | Case | What the design does | Guarded by |
|---|---|---|---|
| 6 | **The worker repeats a send** after a crash between the outcome and the event. | Each event's uuid is made from its seed (`handover.md`, section 2): the `publish_attempts` row for worker events, the post and `approved_at` for scheduling. Its time comes from the row. A repeated send is identical, while a post that fails twice has two attempts and two events. PostHog's handling of repeated uuids is not documented (`study.md`, 2.4); part 3 tests it on the real project first. | A test runs the publish path's event step twice for one attempt and expects one fixed uuid. A second attempt gives a second uuid. |
| 7 | **Paddle sends a webhook twice, late, out of order, or replayed by hand.** Delivery is at least once and unordered; a replay keeps `event_id`. | The billing slice records `event_id` in the same transaction as the subscription change. It sends the event only when that insert is new, with seed `event_id` and time `occurred_at`. MRR is read from the provider's current state, never by adding event amounts. | Billing-slice tests: the same webhook twice sends one event; `updated` before `created` gives the right final plan. |
| 8 | **Revenue counted twice from two sources.** | Each chart names its one source: per-account revenue and the funnel come from our events, and MRR from the provider. | The tile list in `docs/architecture.md` names each source. |
| 9 | **Sandbox payments counted as revenue.** | Production holds only live keys; sandbox events are not sent. | Billing-slice test. |
| 10 | **Our own and test accounts inflate the numbers.** | The founder's and test accounts get the person property `internal` by hand in PostHog, and every dashboard filters on it. Demo and test databases have no key. | Checked by hand when the dashboards are built. |
| 11 | **Site visits cannot be joined to accounts.** Cookieless counting gives no id that crosses from builtiz.com to app.builtiz.com. | The acquisition dashboard puts site counts beside `account_created` by day, in aggregate. Carrying `utm_*` through sign-up waits for sign-ups to open. It needs an allowlist of characters and a decided place to hold them through a network sign-in. | Nothing to test now. |

## Deletion and backups

| # | Case | What the design does | Guarded by |
|---|---|---|---|
| 12 | **The PostHog person outlives the account.** | After its commit, `delete-account` deletes the PostHog person, events and recordings through the bulk delete by distinct id. Part 4 confirms the exact call first. A failure prints `PostHog: not deleted (<kind>)` and leaves `deleted_accounts.analytics_deleted_at` empty. `delete-account --analytics` retries every empty row, and the runbook says to run it whenever a deletion printed that line. The dry run never calls PostHog. A missing personal key while `POSTHOG_KEY` is set refuses before deleting anything. | Tests against a stand-in PostHog: one call with the right id; a failure leaves the column empty; `--analytics` retries; the dry run makes no call; a missing key refuses. |
| 13 | **An event arrives after the delete and makes the person again.** | The gate reads the account on every send, so an event for a deleted account is dropped. The command waits past the SDK's flush interval before calling PostHog, so events already queued are in before the delete. | Stand-in test: an event queued just before the commit is ingested before the delete call. An event sent after it is dropped by the gate. |
| 14 | **PostHog's backups keep data longer than the policy says.** Events are deleted at weekends and kept in backups about two weeks; "app data" backups last about 12 months. | Question 3 sets the words: a worst case of about 28 days for events. Part 4 first finds out where person records are backed up. Person properties hold no email, name or handle. | The copy pass and the privacy page's review. |
| 15 | **Sentry holds person data that cannot be deleted per person.** | No account id, email, IP or name, and no error words, are sent (case 5). Sentry's "prevent storing IP addresses" is on (the founder's hands). Each event id is logged on our side, so an error is traced through our logs. | A unit test on the Sentry options. One real event is read in Sentry by hand. |
| 16 | **Turning sharing off leaves data at PostHog.** | `PATCH /api/analytics` with `false` saves the choice, then deletes the PostHog person with the same call as deletion. A failure keeps the choice and logs it. `--analytics` also re-issues the delete for every account with `analytics_off_at` set; deleting a person who is already gone does no harm. | API test against a stand-in PostHog. |

## Off, blocked, down or slow

| # | Case | What the design does | Guarded by |
|---|---|---|---|
| 17 | **A self-hosted copy sends anything.** | With no `POSTHOG_KEY` or `SENTRY_DSN`, the module is a no-op that opens no connection, and the web app fetches no Sentry code. | A test starts the module with no key and asserts no network call. A production build with no keys makes no request to another host, measured as #59 did. |
| 18 | **Preview, dev, test or CI builds send events.** | Keys are set only in Vercel's and Render's production environments, not Preview. CI and tests have none. | The build session lists which variable goes where; the founder's prompt checks it. |
| 19 | **PostHog is down or slow.** | `sendEvent` never awaits in a request or a publish. The SDK batches in memory with a bounded queue; overflow and failed sends are dropped and counted in a log line. | A stand-in PostHog that hangs: a schedule request answers in its usual time and a publish settles. |
| 20 | **Analytics breaks publishing.** | Events run after the outcome commits, outside the transaction, and `sendEvent` never throws (`handover.md`, "This slice touches the publishing engine"). | The fake transport throws and hangs; each post still settles exactly once. |
| 21 | **The worker stops for a deploy and loses buffered events.** It has 90 seconds to finish its posts. | On `SIGTERM` the worker finishes its posts, then calls `shutdown()` with a 5-second limit. The SDK's default is 30 seconds, so the limit is set. What is left after that is dropped and counted. The API does the same. | A test of the stop order. |
| 22 | **Ad blockers block PostHog or Sentry.** | App events come from the server, so they are unaffected. Site visits are a lower bound, and the acquisition dashboard says so. Browser errors are undercounted. No proxy for now (2 Dec, site basics). | Stated on the dashboard. |
| 23 | **Sentry makes the app slower.** | The browser SDK runs without replay, tracing or DOM breadcrumbs. | Measure the Write screen's first JS on a production build before and after, and record both. |

## Choices and timing

| # | Case | What the design does | Guarded by |
|---|---|---|---|
| 24 | **Counting starts for a tester before the notice.** | The migration sets `analytics_off_at` on every existing account, so nothing about them is sent until they turn the switch on (question 2). | A migration test: an existing account starts off; a new one starts on. |
| 25 | **Sharing turned off in one tab while another is working.** | The gate reads the account on every send, so no event leaves after the save commits, whichever tab or process sends it. | API test: turn it off, then schedule; no event. |
| 26 | **Opt-in recording withdrawn** (only once recording is built, question 4). | Stop at once in that tab; other tabs on their next page load; past recordings age out with the project's retention or go with the person on deletion. The full list is in `handover.md`, section 5. | Built with recording. |
