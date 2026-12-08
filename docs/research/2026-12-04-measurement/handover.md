# Hand-over: measurement, phase 1 (research and brief)

As of 2 Dec 2026. Phase 1 of `docs/slice-recipe.md` (steps 1 to 4) for the measurement slice. Nothing is built. A new session needs only this folder:

- `handover.md` (this file): the brief, the data and API names, the parts with what each waits on, the connected pieces, what is left.
- `questions.md`: five decisions only the founder can make, one batch. Section 3 says which part waits on which answer.
- `study.md`: facts only. The re-check of PostHog, Sentry and Paddle docs, what changed since the 2 Dec notes, and the references searched.
- `stress-cases.md`: the failure cases, what the design does about each, and the test that guards it.

One review on model Fable read this folder on 2 Dec: 30 findings. All were accepted and changed this plan except the three in section 6.

## The decision this builds on

The measurement row, 2 Dec 2026 ("All as recommended"), about 3 to 4 days, live before sign-ups open:
- PostHog in its own organisation on EU Cloud, Sentry for errors and the uptime monitor, Paddle's webhook events for revenue.
- The site counts visits without cookies or person profiles; #59 ships that part.
- App events come from the API and worker, keyed by account id.
- Replays only when a person opts in, with all text masked.
- Post text is never captured: a test types a marker in the composer and fails if any analytics request holds it.
- Autocapture is off in the composer, previews, drafts and Calendar. MCP arguments are stripped.
- Six dashboards: acquisition, activation, retention, posting health, AI assistants, revenue.
- The privacy policy is updated, account deletion also deletes the PostHog person, and current testers get the 30-day notice email before app analytics start.

Earlier rows that still hold:
- The 18 Nov stack: Sentry and PostHog.
- The 19 Nov dependency approval: Sentry for Next.js, Playwright with axe, zod.
- The 19 Nov deletion row: a hard delete removes the "analytics person".
- The 20 Nov uptime row (Better Stack), which question 1 may replace.

**Before it starts, the build session checks that the Register row for each answered question exists.**

## Job checklist (from the coordinator's brief)

| Asked | Where | State |
|---|---|---|
| The brief | Section 1 | Done |
| Data and API names: one typed event module, events and properties, person properties, settings, where each is sent from | Section 2 | Done |
| Decisions still open, one batch | `questions.md` | Done; sent to the coordinator |
| The study: the 2 Dec notes re-checked against current vendor docs, changes flagged | `study.md`, 2.12, 3.1, 3.4 | Done. The npm pages for SDK versions and Sentry's NestJS guide did not load: marked not found |
| References search by stars and reputation | `study.md`, 6 | Done |
| Stress cases: canary leak, autocapture in contenteditable, deletion and PostHog backups, self-hosted copies, ad blockers, replay opt-in withdrawn, Paddle replays and double revenue | `stress-cases.md` | Done |
| Connected pieces for the founder to approve | Section 4 | Done |
| No code | | Held |

## 1. The brief

### What a person can do when it is done

The person never sees analytics, only one choice and a promise. The founder sees the dashboards.

1. **Choose in Settings.** A new "Privacy" section, built from the existing `Section` and switch components, holds one switch: **"Share how I use Builtiz"**.
   - Its sentence: "Builtiz counts what you do, like connecting an account or scheduling a post, never what you write."
   - The switch is on for accounts made after the new policy, and off for accounts that exist today (question 2).
   - Turning it off stops counting and deletes what PostHog holds for the account.
   - The copy pass sets the final words.
   - States:
     - Loading: the switch is disabled with its label.
     - Saved: quiet, as every other setting.
     - A failed save: the switch goes back and the toast says "Couldn't save this. Nothing changed. Try again."
2. **Read in the privacy policy** what is counted, by whom (PostHog in the EU), and what is never sent: post text, drafts, titles, links, handles, names. Also how long it is kept, how to object, and that Sentry receives error reports with no person data.
3. **Delete the account and have the analytics go too**, within the time question 3 settles.
4. **Use Builtiz at the same speed.** Analytics never delays a request or a post. The app loads no PostHog code (question 4).

**The founder gets:**
- The dashboards in PostHog.
- An email from the uptime monitor when posting stops.
- A Sentry issue for each new error, with no person data in it.

**Opt-in session recording is proposed for after sign-ups open** (question 4). Section 5 keeps its design for then.

### States and failures

| Case | What happens |
|---|---|
| Sharing off | The next event for that account is dropped (the gate reads the account on every send), and the PostHog person is deleted. Sentry still receives errors, which carry no account id |
| PostHog down or slow | Nothing waits. Events are dropped after the SDK's retries, and a log line counts them (stress 18) |
| No keys (self-hosted, preview, CI, tests) | Nothing is sent and no vendor code is fetched (stress 16, 17) |
| Account deleted | After the commit, the command waits past the SDK's flush interval, then deletes the PostHog person, events and recordings. A failure is printed; `delete-account --analytics` retries (stress 12, 13) |
| Account made before the new policy | Sharing starts off; the tester may turn it on (question 2) |

### This slice touches the publishing engine

Events are sent from the publish path, the sweeper and the worker's shutdown. `apps/api/CLAUDE.md` protects that lane, so this brief says so here.

The rule: `sendEvent()` runs only after a claim or outcome has committed, never inside the transaction. It never throws, and nothing waits on it. A failure in it can never change a claim, an attempt or a post's status. A test makes the fake transport throw and hang, then checks that a post still settles exactly once.

### What later slices add

- **The assistant slice** sends `assistant_connected`, `assistant_disconnected`, `assistant_tool_called` and `assistant_drafts_approved` from its one enforcement module, using this catalogue. That fills the AI assistants dashboard.
- **The billing slice** sends `checkout_started`, the `subscription_*` events, `payment_refunded` and `plan_limit_reached` from its webhook handler, after recording each `event_id`. That fills the revenue dashboard. MRR comes from the payment provider's own figures.
- **Sign-ups open:** add `utm_*` and the Start link's page to `account_created`, with a decided place to carry them through a network sign-in (stress 11).
- **After sign-ups open:** opt-in recording (section 5), if question 4 is answered that way.
- **Later choices:** a reverse proxy against ad blockers, surveys, flags, and AI observability in privacy mode with AI drafting.

### Design choices made here (the author's; recorded, not asked)

- **The distinct id is the account id**, as the row says. Every person property and the deletion target use it. Group analytics is not used: PostHog's own pages disagree on its price (`study.md`, 2.1), and with one person per account it is not needed.
- **Assistant tool calls get our own event,** not PostHog's `@posthog/mcp` wrapper. The wrapper sends `$mcp_parameters` and `$mcp_response`, which would hold draft text, and its cleaning targets secrets, not prose. With our own event there is nothing to strip.
- **Sentry holds no person data and no error words** (stress 5, 15):
  - `dataCollection` is set explicitly, since SDK v11 collects user details and request bodies by default (`study.md`, 3.4). The user context is never set.
  - On the API and worker, `beforeSend` replaces `exception.value` with the error's type and code. Database errors can quote row values.
  - In the browser, the click breadcrumbs are off. They describe an element by its `aria-label`, and the drafts list puts a draft's title there (`write-frame.tsx`).
  - Query strings are cut from every URL. Sentry's replay is not used.
  - Each captured error writes the Sentry event id to our log, so the two can be matched.
- **Every event has a fixed uuid** made from a seed (the table in section 2). A repeat of the same send is identical, while real repeats (a post failing twice) stay distinct.
- **One gate, read on every send:** `sendEvent()` reads the account (an indexed read of one row). It drops the event when the account is gone or sharing is off. At 500 posts a minute that is 500 more reads on the worker's connections. Measure it in part 3 with the load test's burst. If it costs, read once per publish batch.
- **Analytics is off unless its keys are set,** as on the site (#59).
- **Our own accounts** (the founder's, test, demo) are marked by hand in PostHog with the person property `internal`, and every dashboard filters on it. No setting is needed.
- **Activation, a hypothesis to test against week-4 retention:** a post posted within 7 days of `account_created`.

## 2. Data and API names

Names follow `packages/db/CLAUDE.md`, "One word per idea" and the glossary in `docs/ui-copy.md`. One idea, one word in code: **analytics** (the package, the column, the API path, the docs section). The person reads "Share how I use Builtiz".

### Event names

- The site's events in #59 are lowercase snake case, the thing and then a past-tense verb: `site_demo_typed`, `site_launch_clicked`, `site_launch_joined`.
- App events follow `<thing>_<past verb>` too. Where a post status is the fact, the schema's status word is used as it stands (`post_posted`, `post_failed`, `post_unconfirmed`, `post_on_hold`). Verbs come from the glossary (connect, schedule, approve, post).
- PostHog's `category:object_action` style, proposed in the 2 Dec notes, is not used.

### The typed event module

- A new workspace package, **`packages/analytics`** (`@builtiz/analytics`). It is the only importer of `posthog-node`, as `packages/queue` is for pg-boss.
- `src/events.ts` holds the catalogue: each event name maps to a zod schema whose fields are enums, numbers, booleans or our own UUIDs. There are no strings outside an enum, so free text is a type error and a runtime refusal.
- `src/send.ts` exports `sendEvent(db, accountId, event, properties, { seed, at })`. It checks the schema and runs the gate. It queues without waiting and never throws into the caller.
- `src/person.ts` exports `setPerson` (gated the same way) and `deletePerson(accountId)`.
- `src/shutdown.ts` flushes, with a 5-second limit.
- `src/fake.ts` is a fake transport that records events for tests. It stands in for PostHog, not Postgres; tests use real Postgres.
- Enums come from existing lists, never copies:
  - `network` comes from the network registry and leaves out Builtiz's test network; its events are dropped.
  - Failure reasons come from `PROBLEMS` and `ATTEMPT_OUTCOMES`, and connect refusals from `CONNECT_PROBLEMS` (`packages/connectors/src/contract.ts`, `packages/db/src/schema.ts`).
  - `sign_in_method` comes from the methods `apps/api/src/sign-in/auth.ts` configures (email, google, github, microsoft, twitter, linkedin).

### Events

All events are keyed by account id. "API" means after the change's transaction commits. "Worker" means after the attempt's outcome commits. "Seed" makes the event's uuid: UUIDv5 of the event name and the seed. The time is when the row says it happened.

| Event | Sent from | Properties | Seed and time | Built in |
|---|---|---|---|---|
| `account_created` | API, sign-up | `sign_in_method` | account id; `accounts.created_at` | This slice |
| `social_account_connected` | API | `network`, `reconnected` | social account id plus connect time; that time | This slice |
| `social_account_connect_failed` | API | `network`, `reason` (`CONNECT_PROBLEMS`) | the `connect_starts` row id; now | This slice |
| `social_account_needs_reconnecting` | API or worker | `network`, `reason` (`PROBLEMS`) | social account id plus the problem's time | This slice |
| `social_account_disconnected` | API | `network` | social account id plus time | This slice |
| `post_scheduled` | API | `post_id`, `network`, `made_by` (person, assistant), `post_now`, `lead_time` (under_1h, 1h_to_24h, 1d_to_7d, over_7d) | post id plus `approved_at`; `approved_at` | This slice |
| `post_posted` | Worker | `post_id`, `network`, `made_by`, `delay` (under_1m, 1m_to_5m, 5m_to_30m, over_30m), `attempts` | the `publish_attempts` row id; `posted_at` | This slice |
| `post_failed` | Worker | `post_id`, `network`, `reason`, `retryable` | the `publish_attempts` row id; the attempt's end | This slice |
| `post_unconfirmed` | Worker | `post_id`, `network` | the `publish_attempts` row id | This slice |
| `post_on_hold` | Worker or API | `post_id`, `network`, `reason` | post id plus the hold's time | This slice |
| `assistant_connected` | API (consent) | `assistant` (claude, claude_code, codex, grok_build, vscode, antigravity, cli, other), `can_post` | `assistants.id` | Assistant slice |
| `assistant_disconnected` | API | `assistant` | `assistants.id` plus `disconnected_at` | Assistant slice |
| `assistant_tool_called` | API (the assistant module) | `assistant`, `tool`, `outcome` (read, drafted, scheduled, posting_soon, refused), `refusal` (that module's codes, or none), `duration` (under_1s, 1s_to_5s, over_5s) | `assistant_actions.id`, or random for reads | Assistant slice |
| `assistant_drafts_approved` | API (Approve all) | `count` | the batch id | Assistant slice |
| `plan_limit_reached` | API | `limit` (the plan's limit names) | random | Billing slice |
| `checkout_started` | API | `plan`, `interval` | random | Billing slice |
| `subscription_started`, `subscription_changed`, `subscription_canceled`, `payment_refunded` | API (webhook) | `plan` (and `from_plan` on a change), `interval`, `revenue` (minor units; negative for a refund), `currency`, `tenure_days` on cancel | the provider's `event_id`; its `occurred_at` | Billing slice |

**Not sent, and why:**
- A launch-list event from the server: `site_launch_joined` (#59) already counts it.
- `account_deleted`: an event after deletion would make the person again. Deletions are counted from `deleted_accounts`.
- `signed_in`, `draft_created` and `post_unscheduled` add nothing the six dashboards need yet. Retention counts weeks with a `post_scheduled`.
- `utm_*` and a landing page wait for sign-ups to open.

**Person properties** (from the server, gated): `plan`, `signed_up_on` (a date), `sign_in_method`, `networks_connected`, `assistants_connected`. Never an email, name, handle or time zone. `internal` is set by hand in PostHog.

### Columns (one migration)

| Column | Holds |
|---|---|
| `accounts.analytics_off_at` | When "Share how I use Builtiz" was turned off; empty means counted. The migration sets it to the migration's time on every account that exists (question 2) |
| `deleted_accounts.analytics_deleted_at` | When PostHog accepted the deletion; empty means `--analytics` retries it. The migration fills it with `deleted_at` on existing rows (nothing was ever sent for them) |

### API

- `GET /api/analytics` answers `{ "on": boolean }`.
- `PATCH /api/analytics` takes `{ "on": boolean }`, answers the same shape, and on `false` deletes the PostHog person.
- It runs under the existing session and origin rule.
- The words for the switch and its errors follow `docs/ui-copy.md`.

### Settings (env vars)

| Name | Read by | Holds | Where set |
|---|---|---|---|
| `POSTHOG_KEY` | API, worker | The project key (`phc_…`, public by design). Unset: analytics off | Render production only |
| `POSTHOG_PERSONAL_API_KEY` | API (deletion) | A personal key limited to deleting persons in this one project; a secret (1Password item "PostHog personal API key (Builtiz)"). Missing while `POSTHOG_KEY` is set: `delete-account` refuses, as it does without `TOKEN_KEYS` | Render production only |
| `POSTHOG_PROJECT_ID` | API | The project's number, for the deletion call | Render production only |
| `SENTRY_DSN` | API, worker | Where errors go. Unset: none are sent | Render production only |
| `NEXT_PUBLIC_SENTRY_DSN` | Web | The same for the web app | Vercel Production only, never Preview |
| `SENTRY_AUTH_TOKEN` | Web build | Uploads source maps; a secret (1Password "Sentry auth token (Builtiz)"). Optional | Vercel Production build |

`NEXT_PUBLIC_POSTHOG_KEY` stays as #59 sets it (site only). The PostHog host is fixed in code to `https://eu.i.posthog.com`, as in #59. Every name goes in `.env.example` with one line, and the self-host section says to leave them unset. `apps/web` sets no Content-Security-Policy today, so none changes.

### Dependencies (question 1)

| Package | Licence | Used by | Covered today? |
|---|---|---|---|
| `posthog-node` | MIT | `packages/analytics` | PostHog is in the 18 Nov stack; this SDK is not named in the 19 Nov approval |
| `@sentry/nextjs` | MIT | web | Yes, 19 Nov ("Sentry for Next.js") |
| `@sentry/nestjs` (API), `@sentry/node` (worker) | MIT | API, worker | Sentry is in the stack; these SDKs are not named |
| `@playwright/test` | Apache-2.0 | web tests | Yes, 19 Nov ("Playwright with axe") |

## 3. The build, in order

Each part is its own pull request. They go one at a time on shared files (`docs/parallel-sessions.md`), on branches `claude/measurement-<part>`.

| Part | What | About | Waits on | Depends on |
|---|---|---|---|---|
| 0 | #59 (site basics) merges: it owns the privacy page, `site-claims.ts` and `posthog-js` | | | |
| 1 | **Sentry and the uptime monitor:** errors from the API, worker and app (app.builtiz.com only; Sentry never loads on builtiz.com, so #59's "no request off builtiz.com" holds), with no person data and no error words (stress 5, 15). The privacy policy's Sentry line ships in this same pull request. The app's browser part is held for 30 days after the notice (question 2). First, check the review's claims in `study.md`, 1 against Sentry's and Drizzle's docs | 0.5 day | Questions 1, 2 | |
| 2 | **`packages/analytics`:** the catalogue, `sendEvent` with the gate and the fake transport, the schema-refusal tests. A shared base, sent nowhere yet | 0.5 day | | |
| 3 | **App events and the switch:** the events marked "This slice", the migration, `/api/analytics`, Settings > Privacy (with its reviews, slice-recipe steps 6 to 8), the server canary test, the engine-safety test. First, 15 minutes on the real project: send one event twice with the same uuid, and write in `docs/architecture.md` whether PostHog counts it once | 1 day | Questions 2, 5 | 2 |
| 4 | **Deletion:** `deletePerson` through PostHog's bulk delete by distinct id. Its exact call is confirmed first, since the persons API page did not load. Also the wait past the flush interval, `--analytics`, the runbook line, the dry run that never calls PostHog, and stand-in PostHog tests | 0.5 day | Question 3 (the words) | 2 |
| 5 | **Playwright base and the browser canary test:** config, its own database and ports, sign-in by the `first-person` set-up code on that database, CI. The canary walks every route under `apps/web/app/(app)`, and a route added later fails it until listed. It asserts that no request to PostHog or Sentry holds the canary, and that the interception saw Sentry's requests | 0.5 day | | 1 |
| 7 | **Only if question 4 says "now": opt-in recording** (`auth_users.recording_allowed_at`, `app-recording.ts`, the design in section 5, recording added to the browser canary test) | 1 day | Question 4 | 3, 5 |
| 6 | **Dashboards:** acquisition (site counts beside `account_created` by day), activation, retention, posting health. Each tile is listed in `docs/architecture.md`'s new "Analytics" section, so the dashboards can be rebuilt | 0.5 day | | 3 |

**Scope:** about 3.5 days, inside the 2 Dec estimate. The assistant and revenue dashboards are built in their slices, about 2 hours each. The slice must be live before sign-ups open. With question 2's option A, only Sentry in the app's browser waits on the notice email, for 30 days.

**Tests first** for deletion, the gate, the schema refusals, the canary tests and engine safety. Every stress case names its test.

## 4. Connected pieces (for the founder to approve before anything connected is built)

1. **Privacy policy and `apps/web/lib/site-claims.ts`:**
   - The app's counting: what is counted, by whom, where, for how long, and how to object.
   - Sentry as the error service.
   - What is never sent.
   - The deletion time (question 3).
   - Built on #59's site section, behind a flag until part 3 is live.
2. **The Delete your Builtiz data page and `docs/account-deletion.md`:** analytics is deleted with the account, the reply's backup sentence changes, and the runbook gains `--analytics`.
3. **The notice email to current account holders** (question 2): the build session drafts it; the founder approves and sends it.
4. **Settings > Privacy:** a new section in the app.
5. **`docs/architecture.md`:** an "Analytics" section, the Hosting table, and the gap "Nothing calls `/api/status`" closed.
6. **The self-host guide and `.env.example`:** analytics and Sentry are off unless their keys are set.
7. **The assistant slice (#57):** its events come from this catalogue. Its privacy lines say tool arguments never reach analytics.
8. **The billing slice:** its webhook handler sends the revenue events after recording `event_id`.
9. **Our records:** the Register rows for the five answers, the Task Board card, `docs/PROGRESS.md` "Next".

There is no landing-page claim, listing or MCP change in this slice.

## 5. Opt-in recording, kept for later (if question 4 says later)

The review found these must hold before recording ships:
- The whole app frame is masked or blocked by default, with an allowlist of what may show. Text masking alone leaves attributes such as `aria-label` (a draft's title) in the recording.
- posthog-js starts with `bootstrap: { distinctID: accountId, isIdentifiedID: true }`, so every snapshot carries the account id and deletion reaches it. The canary test asserts it.
- Signing out stops recording, and the next person's consent is read again.
- The settings reuse #59's `POSTHOG_SETTINGS` and list only the differences.
- Withdrawal stops recording at once; past recordings age out with the project's retention.

## 6. Review findings not fully taken

1. **"Move the legal and vendor-account reasoning out of the repo": taken; "move the questions out": not.** `questions.md` stays, as in the assistant research. It keeps neutral facts, and the full reasoning went only to the coordinator.
2. **"Drop the live duplicate check": not taken.** It is kept as 15 minutes in part 3. `post_failed` can repeat for real, so it cannot be counted by unique post.
3. **"The folder date differs from the files' date": not changed.** The folder carries the date the coordinator named; the files carry the date they were written.

## 7. Conflicts for the coordinator

1. **Event names:** the 2 Dec notes proposed `category:object_action`. This plan follows #59's style, so #59 needs no change.
2. **Launch-list event:** dropped; `site_launch_joined` counts it.
3. **Uptime:** the 20 Nov row (Better Stack) and the 2 Dec row (Sentry) disagree (question 1).
4. **Recording:** the 2 Dec row includes opt-in replays. This plan proposes them after sign-ups open (question 4).
5. **The 30-day notice:** the 2 Dec row says testers get it before app analytics start. With existing accounts starting off, no tester's data changes, so nothing waits on it (question 2).
6. **#59's privacy text** keeps visit details "up to 1 year". The app lines sit beside it, and the deletion page gains the analytics line.
7. **#57:** "MCP arguments stripped" becomes "never sent" (our own `assistant_tool_called`); its `assistant_actions.outcome` values are reused.
8. **Revenue depends on billing,** which opens sign-ups, so "live before sign-ups open" still holds.
9. **CI's `secrets` check is red for every pull request** since 22:18 UTC on 2 Dec. CI fetches every branch, and the old branch `claude/site-basics` (commit `edc7df4`) has a made-up PostHog-style test key in a test file, which matches gitleaks' generic key rule. Deleting that branch (#59 replaces it) or changing the line clears it. Noted on #60.

## 8. What is left, and the founder's hands

- **The coordinator:**
  - Bring the five questions to the founder, and record each answer as a Register row.
  - Add the `docs/PROGRESS.md` "Next" line: "Measurement slice: research done (`docs/research/2026-12-04-measurement/`), build about 3.5 days after site basics, before sign-ups open."
- **The founder's hands** (one prompt for Claude.ai, written by the build session):
  - The PostHog organisation on EU Cloud. In its project:
    - "Enable cookieless tracking" (#59 needs it too).
    - Client IP capture off.
    - Session replay left off.
    - A personal API key limited to deleting persons in this project, saved to 1Password.
  - The Sentry organisation for Builtiz in the EU, with "prevent storing IP addresses" on.
  - The uptime monitor (question 1).
  - The data processing agreements.
  - Approving and sending the notice email.
- **Not checked in this phase:**
  - Claims from the review, which the build checks first (`study.md`, section 1): Sentry's breadcrumbs and `aria-label`, Drizzle's error values, PostHog's unmasked attributes.
  - Sentry's NestJS guide.
  - PostHog's defaults for network and console capture.
  - Which call deletes a person by distinct id (part 4 checks it first).
  - How PostHog treats a repeated uuid (part 3).
  - Where PostHog backs up person rows (question 3).
