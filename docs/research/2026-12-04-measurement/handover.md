# Hand-over: measurement, phase 1 (research and brief)

As of 2 Dec 2026. Phase 1 of `docs/slice-recipe.md` (steps 1 to 4) for the measurement slice. Nothing is built. A new session needs only this folder:

- `handover.md` (this file): the brief, the data and API names, the order of pull requests, the connected pieces, what is left.
- `questions.md`: five decisions only Chintan can make, one batch. **Parts 2 and 5 of the build wait for his answers.** Parts 1, 3 and 4 do not.
- `study.md`: facts only. The re-check of PostHog, Sentry and Paddle docs, what changed since the 2 Dec notes, and the references searched.
- `stress-cases.md`: 26 failure cases, what the design does about each, and the test that guards it.

## The decision this builds on

The measurement row, 2 Dec 2026 (Chintan: "All as recommended"), about 3 to 4 days, live before sign-ups open:

- PostHog in its own organisation on EU Cloud, with Sentry for errors and the uptime monitor, and Paddle's webhook events for revenue.
- The site counts visits without cookies or person profiles; that part ships in #59.
- App events come from the API and worker, keyed by account id.
- Replays only when a person opts in, with all text masked.
- Post text is never captured: a test types a marker in the composer and fails if any analytics request holds it.
- Autocapture is off in the composer, previews, drafts and Calendar. MCP arguments are stripped.
- Six dashboards: acquisition, activation, retention, posting health, AI assistants, revenue.
- The privacy policy is updated, and account deletion also deletes the PostHog person.
- Current testers get the 30-day notice email before app analytics start.

Earlier rows that still hold:
- The 18 Nov stack: Sentry and PostHog.
- The 19 Nov dependency approval: Sentry for Next.js, Playwright with axe, zod.
- The 19 Nov deletion row: hard delete removes the "analytics person".
- The 20 Nov uptime row, Better Stack, which question 1 may replace.

**The build session checks the Register row for each answered question before it starts.**

## Job checklist (from the coordinator's brief)

| Asked | Where | State |
|---|---|---|
| The brief | Section 1 | Done |
| Data and API names: one typed event module, event names and properties, person properties, env vars, where each is sent from | Section 2 | Done |
| Decisions still open, one batch | `questions.md` | Done; sent to the coordinator |
| The study: the 2 Dec notes re-checked against current PostHog, Sentry and Paddle docs, changes flagged | `study.md`, 2.12, 3.1, 3.4 | Done. npm pages for the SDK versions and the NestJS SDK page did not load, so those are marked not found |
| A references search by stars and reputation | `study.md`, 6 | Done |
| Stress cases: canary leak, autocapture in contenteditable, deletion and PostHog backups, self-hosted copies, ad blockers, replay opt-in withdrawn, Paddle replays and double revenue | `stress-cases.md` 1, 2, 12 to 14, 16, 20, 22, 6 to 8 | Done, plus 15 more |
| Connected pieces for Chintan to approve | Section 4 | Done; listed for approval |
| No code | | Held |

## 1. The brief

### What a person can do when it is done

The person never sees analytics, only the choices and the promise. Chintan sees six dashboards.

1. **Choose in Settings > Privacy** (a new section of Settings, built from the existing `Section` and switch components):
   - **"Share how I use Builtiz"**: on by default (question 5). "Builtiz counts what you do, like connecting an account or scheduling a post, never what you write. Turn this off and Builtiz stops counting your account."
   - **"Record my sessions to help fix problems"**: off by default. "Builtiz records how pages respond to you, with every word hidden. Recordings are deleted after 30 days."
   - The copy pass sets the final words.
2. **Read in the privacy policy** what is counted, by whom (PostHog, EU), what is never sent (post text, drafts, titles, links, handles), how long it is kept, and how to object. Sentry is named as the error service.
3. **Delete the account and have the analytics go too**, within the time question 3 settles.
4. **Use Builtiz with no change in speed.** Analytics never delays a request or a post, and the app loads no PostHog code unless recording is on.

**Chintan:**
- Sees six dashboards in PostHog, including posting health.
- Gets an email from the uptime monitor when posting stops.
- Sees a Sentry issue for each new error, with no person data in it.

### States and failures

| Case | What happens |
|---|---|
| Sharing off | No event leaves the API or worker for that account from the next request. Sentry still gets errors, which carry no account id |
| Recording on, then off | Recording stops in that tab at once; other tabs stop on their next page load. Past recordings age out within 30 days |
| PostHog down or slow | Nothing waits. Events are dropped after the SDK's retries, and a log line counts them (stress 18) |
| No keys (self-hosted, preview, CI, tests) | Nothing is sent and no vendor code is fetched (stress 16, 17) |
| Account deleted | The PostHog person, events and recordings are deleted after the commit. A failure is printed and retried with `--again` (stress 12, 13) |
| Accounts created before the new policy | Not counted until `ANALYTICS_FROM` (question 2) |

### What later slices add to the same pieces

- **The assistant slice** sends `assistant_connected`, `assistant_disconnected`, `assistant_tool_called` and `assistant_drafts_approved` from its one enforcement module, using this slice's catalogue. That fills the AI assistants dashboard.
- **The billing slice** sends `checkout_started`, the `subscription_*` events, `payment_refunded` and `plan_limit_reached` from its Paddle webhook handler, after the `event_id` is recorded. That fills the revenue dashboard. MRR comes from Paddle's own numbers.
- **Results and AI drafting** (v1.x): AI drafting runs PostHog's AI observability in privacy mode, if used at all. The canary test grows to cover the new text fields.
- **Later, a choice:** the managed reverse proxy against ad blockers, surveys for the price questions, and feature flags.

### Design choices made here (the author's; recorded, not asked)

- **The app's browser sends nothing by default** (question 4 asks to confirm). Every app count comes from the server, so the six dashboards need no browser code. The browser loads `posthog-js` only after the person turns recording on.
- **The distinct id is the account id**, as the row says. Every person property and the deletion target use it too. Group analytics is not used: its price conflicts between PostHog pages (`study.md`, 2.1), and one person per account makes it unneeded today. When accounts gain a second person, the person stays the account. That second person's own recording consent is stored on them.
- **Our own event for assistant tool calls**, not PostHog's `@posthog/mcp` wrapper. The wrapper sends `$mcp_parameters` and `$mcp_response`, which would hold draft text, and its built-in cleaning targets secrets, not prose. With our own event there is nothing to strip.
- **Sentry holds no person data:** no account id, email or IP; `dataCollection` is set explicitly, since SDK v11 collects user details and request bodies by default (`study.md`, 3.4). There is then nothing to delete per person in Sentry, which has no per-person delete. Errors link to our logs by the existing request reference. Sentry's replay is not used, so recordings live in one place.
- **A repeat is harmless.** Each event's `uuid` is derived from what it counts (the post, the Paddle `event_id`), and its time comes from the database row. PostHog's handling of repeated uuids is not documented (`study.md`, 2.4), so the build tests it. Until then, dashboards count unique ids.
- **Analytics is off unless its keys are set,** as on the site (#59).
- **Internal accounts** (Chintan's, test and demo) are marked `internal: true` from a list of account ids, and every dashboard filters on it.
- **Activation, as a hypothesis to test against week-4 retention:** a first post posted within 7 days of `account_created`.

## 2. Data and API names

Names follow `packages/db/CLAUDE.md`, "One word per idea" and the glossary in `docs/ui-copy.md`.

### Event names: one convention, from what has shipped

The site's events in #59 are `site_demo_typed`, `site_launch_clicked` and `site_launch_joined`: lowercase snake case, the thing then a past-tense verb. App events follow the same pattern: `<thing>_<past verb>`. Statuses use the schema's own words (`posted`, `failed`, `unconfirmed`, `on_hold`, `canceled`), and the verbs are the glossary's (connect, schedule, unschedule, approve, post). PostHog's `category:object_action` style, proposed in the 2 Dec notes, is not used, so all events read as one list.

### The typed event module

- A new workspace package, **`packages/analytics`** (`@builtiz/analytics`). It is the only place that imports `posthog-node`, as `packages/queue` is for pg-boss.
- `src/events.ts`: the catalogue. Each event name maps to a zod schema whose fields are enums, numbers, booleans or ids (UUIDs). There are no free-text fields; a string that is not in its enum is a type error and a runtime refusal.
- `src/send.ts`: `count(accountId, event, properties, { at, uuid })` checks the schema, then does nothing in these cases: no key, a person who objected, an account created before `ANALYTICS_FROM`. Otherwise it queues the event without waiting. It never throws into the caller.
- `src/person.ts`: `setPerson(accountId, props)` for person properties, and `deletePerson(accountId)` for deletion.
- `src/shutdown.ts`: flush with a 5-second limit.
- `src/fake.ts`: a fake transport that records events, for tests. It is a stand-in for PostHog, not for Postgres; tests still use real Postgres.

### Events

All events are keyed by account id. "API" means a controller or service after its transaction commits. "Worker" means the publish path after the claim's conditional update.

| Event | Sent from | Properties (all enums, numbers, booleans or ids) | Built in |
|---|---|---|---|
| `account_created` | API, sign-up | `sign_in_method` (email, google, github, microsoft, x, linkedin), `utm_source`, `utm_medium`, `utm_campaign` (only `[a-z0-9_-]`, at most 40 characters), `landing_page` (a path in `SITE_PAGES`, or `other`) | This slice |
| `signed_in` | API | `sign_in_method` | This slice |
| `social_account_connected` | API | `network`, `first_for_network`, `reconnected` | This slice |
| `social_account_connect_failed` | API | `network`, `reason` (the connect flow's existing refusal codes) | This slice |
| `social_account_needs_reconnecting` | API or worker | `network`, `reason` | This slice |
| `social_account_disconnected` | API | `network` | This slice |
| `draft_created` | API | `source` (composer, assistant) | This slice |
| `post_scheduled` | API | `post_id`, `network`, `source` (person, assistant), `post_now`, `lead_time` (under_1h, 1h_to_24h, 1d_to_7d, over_7d), `first_post` | This slice |
| `post_unscheduled` | API | `post_id`, `network` | This slice |
| `post_canceled` | API | `post_id`, `network` | This slice |
| `post_posted` | Worker | `post_id`, `network`, `source`, `delay` (under_1m, 1m_to_5m, 5m_to_30m, over_30m, from the due time), `tries` | This slice |
| `post_failed` | Worker | `post_id`, `network`, `reason` (the engine's failure codes), `retryable` | This slice |
| `post_unconfirmed` | Worker | `post_id`, `network` | This slice |
| `post_on_hold` | Worker or API | `post_id`, `network`, `reason` | This slice |
| `assistant_connected` | API (OAuth consent) | `assistant` (claude, claude_code, codex, grok_build, vscode, antigravity, cli, other), `can_post` | Assistant slice |
| `assistant_disconnected` | API | `assistant` | Assistant slice |
| `assistant_tool_called` | API (the assistant module) | `assistant`, `tool` (the tool names), `outcome` (read, drafted, scheduled, posting_soon, refused, as `assistant_actions.outcome` plus read), `refusal` (that module's codes, or none), `duration` (under_1s, 1s_to_5s, over_5s) | Assistant slice |
| `assistant_drafts_approved` | API (Approve all) | `count` | Assistant slice |
| `plan_limit_reached` | API | `limit` (x_posts, x_link_posts, posts, drafts, accounts_per_network) | Billing slice |
| `checkout_started` | API | `plan`, `interval` (month, year) | Billing slice |
| `subscription_started` | API (webhook) | `plan`, `interval`, `revenue` (minor units, number), `currency`, `subscription_id` | Billing slice |
| `subscription_changed` | API (webhook) | `from_plan`, `to_plan`, `interval`, `revenue`, `currency` | Billing slice |
| `subscription_canceled` | API (webhook) | `plan`, `tenure_days` | Billing slice |
| `payment_refunded` | API (webhook) | `revenue` (negative), `currency` | Billing slice |

**Not sent:**
- No server-side launch-list event: `site_launch_joined` (#59) counts it already.
- No `account_deleted`: an event after deletion would make the person again. Deletions are counted from `deleted_accounts`.
- No event when sharing or recording is switched on or off.

**Person properties** (set from the server with `$set`): `plan`, `signed_up_on` (a date), `sign_in_method`, `networks_connected`, `assistants_connected`, `internal`. Never an email, name, handle or time zone.

**In the browser, only when recording is on** (`apps/web/lib/app-recording.ts`, settings pinned by a test):
- `posthog-js` with `person_profiles: 'identified_only'` and `identify(accountId)`.
- `persistence: 'memory'`.
- `autocapture: false`, `capture_pageview: false`, `disable_surveys: true`.
- `session_recording` with `maskAllInputs: true`, `maskTextSelector: '*'` and images, video and canvas blocked.
- `ph-no-capture` on the composer, previews, the drafts list and the Calendar's entries.
- A `before_send` that lets out only the snapshot events.

### Tables and columns (one migration)

| Column | Holds |
|---|---|
| `accounts.analytics_objected_at` | When the account turned "Share how I use Builtiz" off; empty means counted |
| `auth_users.recording_allowed_at` | When the person turned recording on; empty means off. Our column on the sign-in library's table, kept out of the library's own fields. The build checks this against Better Auth 1.7.27 |
| `deleted_accounts.analytics_deleted_at` | When PostHog accepted the deletion; empty means `--again` retries it |

### API

- `GET /api/privacy-choices` returns `{ sharing: boolean, recording: boolean }`.
- `PATCH /api/privacy-choices` takes either or both and answers the same shape.
- Under the existing session; covered by the existing origin rule.

### Settings (env vars)

| Name | Read by | Holds | Where set |
|---|---|---|---|
| `POSTHOG_KEY` | API, worker | The project key (`phc_…`, public by design). Unset: analytics off | Render production only |
| `POSTHOG_PERSONAL_API_KEY` | API (the delete command) | A personal key that can delete persons; a secret (1Password item "PostHog personal API key (Builtiz)") | Render production only |
| `POSTHOG_PROJECT_ID` | API | The project's number, for the delete call | Render production only |
| `ANALYTICS_FROM` | API, worker | The date from which accounts created before the new policy are counted (question 2) | Render production |
| `ANALYTICS_INTERNAL_ACCOUNT_IDS` | API, worker | Account ids marked `internal` | Render production |
| `SENTRY_DSN` | API, worker | Sentry project address. Unset: errors are not sent | Render production only |
| `NEXT_PUBLIC_POSTHOG_KEY` | Web (site from #59; app recording) | Same project key | Vercel Production only, never Preview |
| `NEXT_PUBLIC_SENTRY_DSN` | Web | Sentry project address for the browser and server | Vercel Production only |
| `SENTRY_AUTH_TOKEN` | Web build | Uploads source maps; a secret (1Password "Sentry auth token (Builtiz)"). Optional; without it, stack traces are minified | Vercel Production build |

The PostHog host is fixed in code to `https://eu.i.posthog.com`, as #59 does. All of these go in `.env.example` with one line each, and in the self-host section: leave them unset.

## 3. The build, in order

Each part is its own pull request, one at a time on shared files (`docs/parallel-sessions.md`).

0. **Wait for #59** (site basics) to merge. It owns the privacy page, `site-claims.ts` and `posthog-js` in the web app. This slice extends them.
1. **Playwright base (about 0.5 day).** The first browser test suite in the repo: config, a test database and app on their own ports, and one smoke test. Approved 19 Nov ("Playwright with axe"). It is a shared base, so it goes first, on its own.
2. **Server events, choices, deletion and Sentry (about 1.5 days):**
   - `packages/analytics`, the catalogue, and the events marked "This slice".
   - The objection and `ANALYTICS_FROM` gates.
   - The migration, the privacy-choices API, and Settings > Privacy.
   - `delete-account` deleting the PostHog person, with `--again`.
   - Sentry in the API, worker and web (errors only, no person data), and the uptime monitor (question 1).
   - The server canary test, and the privacy policy's app lines behind a `site-claims.ts` flag.
   - Waits on questions 2, 3 and 5.
3. **Duplicate check (about 1 hour, on the real project):** send one event twice with the same uuid and see whether PostHog counts it once. Write the answer in `docs/architecture.md`.
4. **Recording opt-in and the browser canary test (about 1 day):** `app-recording.ts`, the `ph-no-capture` marks, and the canary test with and without recording. Measure the Write screen's first JS before and after. Waits on question 4.
5. **Dashboards (about 0.5 day):** build the six in PostHog from a written list in `docs/measurement.md` (each tile, its event, filter and source), so they can be rebuilt. The AI assistants and revenue tiles show "no data until …" until those slices send.

**Scope against the current order:** about 3.5 days, inside the 2 Dec estimate of 3 to 4. Revenue and assistant events add about 2 hours each to their slices, which call this catalogue. The slice must be live before sign-ups open. With question 2's option A, the email's date does not hold up the opening.

**Tests first** for deletion and for anything that protects a person's words (the canary tests, the schema refusals, the objection gate). Every stress case names its test.

## 4. Connected pieces (for Chintan to approve before anything connected is built)

1. **Privacy policy and `apps/web/lib/site-claims.ts`:** the app's usage counting (what, by whom, EU, how long), recordings with consent, Sentry as the error service, what is never sent, how to object, and the deletion time (question 3). Built on #59's site section, behind a flag until analytics start.
2. **Delete your Builtiz data page and `docs/account-deletion.md`:** analytics deleted with the account, the reply template's backup sentence, and the runbook's new output line.
3. **The 30-day notice email to current account holders:** the build session drafts it, and Chintan approves and sends it.
4. **Settings > Privacy:** a new section in the app's Settings.
5. **`docs/architecture.md`:** a "Measurement" section, the Hosting table, and the "Nothing calls `/api/status`" gap closed by the uptime monitor.
6. **The self-host guide and `.env.example`:** analytics and Sentry are off unless their keys are set.
7. **The assistant slice (#57's plan):** its events come from this catalogue, and its privacy lines say MCP arguments never reach analytics.
8. **The billing slice:** its webhook handler sends the revenue events after recording `event_id`, and MRR comes from Paddle.
9. **Vendor accounts (Chintan's hands):** the PostHog organisation (EU), the Sentry organisation (EU), and the uptime monitor.
10. **Our records:** the Register rows for the five answers, the Task Board card, `docs/PROGRESS.md` "Next".

There is no landing-page claim, listing or MCP server change in this slice itself.

## 5. Conflicts for the coordinator

1. **Event names.** The 2 Dec notes proposed `category:object_action`, present tense. The shipped site events (#59) are `site_demo_typed` style. This plan follows #59, so #59 needs no change.
2. **Launch-list event.** The 2 Dec notes had a server event `launch_list:email_submit`. It is dropped, since `site_launch_joined` (#59) counts the same thing.
3. **Uptime:** the 20 Nov Register row (Better Stack) and the 2 Dec row (Sentry) disagree (question 1).
4. **Autocapture scope:** the 2 Dec row turns autocapture off in four areas; this plan proposes the app's browser sends nothing by default (question 4).
5. **#59's privacy text** says visit details are kept "up to 1 year". The new app lines must sit beside it without contradicting it, and the deletion page gains the analytics line.
6. **#57 (assistant slice):** its connected piece 10 says "MCP arguments stripped". This plan sends no MCP arguments at all (our own `assistant_tool_called`), which is stricter, so no conflict. Its `assistant_actions.outcome` values are reused as the event's `outcome`.
7. **Revenue depends on billing,** which comes after the assistant slice. "Live before sign-ups open" holds, since billing opens sign-ups. Revenue tiles stay empty until billing merges.
8. **Sentry region:** the 18 Nov stack says "each app gets its own project inside shared vendor accounts". Sentry's region cannot change after an organisation is created (`study.md`, 3.3). If the existing Sentry organisation is in the US, an EU home for Builtiz's errors needs a new organisation. This is the same choice already made for PostHog.

## 6. What is left, and Chintan's hands

- **The coordinator:** bring the five questions to Chintan and record each answer as a Register row. Add the `docs/PROGRESS.md` "Next" line (this session may not touch it): "Measurement slice: research done (`docs/research/2026-12-04-measurement/`), build about 3.5 days after site basics, before sign-ups open."
- **Chintan's hands:**
  1. Create the PostHog organisation on EU Cloud (already owed).
  2. In the PostHog project, switch on "Enable cookieless tracking". #59 needs this too, or PostHog drops its events.
  3. Create a personal API key that can delete persons, into 1Password.
  4. Create the Sentry organisation in the EU, if the existing one is in the US.
  5. Accept the PostHog and Sentry data processing agreements.
  6. Set up the uptime monitor (question 1).
  7. Approve and send the 30-day notice email.
- **Not checked in this phase:** the newest `posthog-node`, `@sentry/nextjs` and `@sentry/nestjs` versions (npm did not load); Sentry's NestJS guide; PostHog's network-recording default; how PostHog treats a repeated uuid (build step 3); and Dodo Payments' webhooks, if Paddle declines.
