# Measurement: study (facts only)

As of 2 Dec 2026. This re-checks the measurement research of 2 Dec against the vendors' current docs, read on 2 Dec 2026. It holds facts with their sources and no recommendations; those are in `handover.md`. A claim is marked **checked** (read on a page today, quoted or restated), **conflict** (two vendor pages disagree), or **not found** (the page did not say it, or did not load). Prices are list prices in USD; nothing here is about an account Builtiz holds.

## 1. Our own records (read today)

- The stack, decided 18 Nov: errors with Sentry, analytics with PostHog. The 19 Nov dependency approval names "Sentry for Next.js" and "Playwright with axe".
- The uptime alert, decided 20 Nov: Better Stack's free plan, one monitor on `/api/status`, email when it does not answer 200. `docs/architecture.md` ("Known gaps") still says nothing calls `/api/status`. The 2 Dec measurement row reads "Sentry for errors and the uptime monitor" (question 1).
- Account deletion, decided 19 Nov: a hard delete removes "rows, files, network sign-ins and analytics person"; backups are 7 days. `docs/account-deletion.md` and `apps/api/src/delete-account.ts` delete in one transaction, then end network sign-ins after the commit. `--again` re-applies logged deletions after a restore.
- The site part ships in #59 (branch `claude/site-basics-v2`, open on 2 Dec): `posthog-js` on EU Cloud with `cookieless_mode: 'always'`, `persistence: 'memory'`, `person_profiles: 'never'`, autocapture, replay, surveys and flags off, a `before_send` allowlist of events and fields, nothing loaded with Do Not Track or Global Privacy Control, and nothing at all without `NEXT_PUBLIC_POSTHOG_KEY`. Events: `$pageview`, `site_demo_typed`, `site_launch_clicked`, `site_launch_joined`. It adds a "Visits to the public pages" section to the privacy page with PostHog as a processor (EU, Germany) and 1 year of visit data.
- The assistant research (#57, `docs/research/2026-12-02-ai-assistant/`) puts every way in through one module and an `assistants` row, with `assistant_actions.outcome` in `drafted`, `scheduled`, `posting_soon`, `refused`. Its connected piece 10 asks this slice for the "AI assistants" dashboard, stripped MCP arguments, and events keyed by account.
- The schema has `accounts` (id, time zone) and `auth_users` (one person; one person per account today). Post statuses: `scheduled`, `publishing`, `posted`, `failed`, `unconfirmed`, `canceled`, `on_hold`.
- The web app's tests are vitest only. No Playwright suite exists yet. `apps/web` sets no Content-Security-Policy.
- `write-frame.tsx` puts a draft's title or opening words in an `aria-label`, and `saved-choices.tsx` puts a saved choice's name in one. The API has no request id today.
- Reported by the Fable review and **not checked against vendor docs** (the build checks each first): Sentry's click breadcrumbs describe an element by its `aria-label`; Drizzle's query errors carry the query's values; PostHog's recorder leaves attributes unmasked when text is masked.
- The composer is Lexical, a `contenteditable` element (`docs/architecture.md`, Pieces).

## 2. PostHog

### 2.1 Price and plan (checked, https://posthog.com/pricing.md)
- Events: 1,000,000 a month free, then $0.00005 each. The identified-events (person profile) add-on: 1,000,000 free, then $0.000198. Session replay: 5,000 recordings free, then $0.005. Error tracking: 100,000 exceptions free. Data pipelines (warehouse rows): 1,000,000 free.
- Free plan: 1 project, 1-year retention. Paid: 6 projects, 2-year retention (plans bought before 5 Nov 2026 keep 7 years while unchanged). "Billing is per organization… one free tier."
- **Conflict:** group analytics is listed on the pricing page (1M free, then $0.000071), but `docs/libraries/js/usage.md` says "This is a paid feature and is not available on the open-source or free cloud plan."

### 2.2 Cookieless mode (checked, https://posthog.com/docs/privacy/data-collection.md)
- The project must have "Enable cookieless tracking" switched on (Settings > Project > Web analytics); without it "PostHog discards cookieless events."
- `always` never stores PostHog data in cookies or storage and ignores opt-in and opt-out calls. Session replay and surveys do not work in either cookieless mode; heatmaps do.
- Users are counted with a hash made on PostHog's servers.

### 2.3 Server SDK (checked, https://posthog.com/docs/libraries/node.md)
- Docs install `posthog-node@~6.0`. The npm registry (`npm view`, 2 Dec) gives `posthog-node` 6.3.0, MIT, and `posthog-js` 1.456.7, Apache-2.0 AND MIT.
- Person profiles are skipped per call with `options: { process_person_profile: false }`.
- "Call shutdown before your process exits, or the last events are lost." The default shutdown timeout is 30 seconds.
- **Conflict:** the `disableGeoip` default is false in the core options table and true for Node in another part of the same page. The build sets it explicitly.
- `before_send` on the server: "If a function returns null, the event will be dropped."

### 2.4 Duplicate events (not found)
- No page read today says how PostHog treats two events with the same `uuid`. The build session tests it against the real project before relying on it (handover, step 3).

### 2.5 Deleting a person (checked, https://posthog.com/docs/privacy/data-storage.md)
- `DELETE /api/projects/<project_id>/persons/<person_uuid>?delete_events=true&delete_recordings=true` with a personal API key. A bulk delete accepts `distinct_ids` and answers 202.
- The person goes "usually within a few minutes". Events are deleted "during non-peak usage times (weekends on PostHog Cloud)". Recordings are "permanently destroyed using crypto-shredding".
- "Data you delete stays in existing backups until those backups expire": event backups about two weeks, app data about 12 months.
- The persons API page (`/docs/api/persons.md`) answered 404; the endpoint above comes from the data-storage page.

### 2.6 Session replay (checked)
- Inputs are masked by default. General text is "not masked by default". `maskTextSelector: "*"` masks all text other than inputs. `ph-no-capture` replaces an element "with a block of the same size". The mask class is `ph-mask` (https://posthog.com/docs/session-replay/privacy.md, https://posthog.com/docs/libraries/js/usage.md).
- Whether a `contenteditable` is masked as an input: **not found**.
- `disable_session_recording: true`, then `posthog.startSessionRecording()`, is the documented opt-in. `stopSessionRecording()` "stops/pauses" a recording. No page says that stopping deletes recordings already made. `opt_out_capturing()` stops events and replays (https://posthog.com/docs/session-replay/how-to-control-which-sessions-you-record.md).
- Retention: free up to 30 days, pay-as-you-go up to 90 days (https://posthog.com/docs/session-replay/data-retention.md).
- Network recording default: **not found** today (the 2 Dec notes read it as off).

### 2.7 Autocapture (checked, https://posthog.com/docs/product-analytics/autocapture.md, https://posthog.com/docs/libraries/js/config.md)
- Captured by default: clicks on links, buttons, forms, inputs, selects, textareas and labels, with the element's text ("clicked span with text…"), and **"Changes on content with contenteditable="true""**.
- Form values are not captured. `mask_all_text` and `mask_all_element_attributes` default to false. By default, `css_selector_ignorelist` skips `.ph-no-autocapture`, and a custom list replaces that default.
- **Conflict:** `config.md` gives `capture_copied_text` default false; `autocapture.md` lists clipboard copies among the defaults.

### 2.8 MCP analytics (checked, https://posthog.com/docs/mcp-analytics.md and its events, privacy and identifying-users pages)
- Package `@posthog/mcp`. Events: `$mcp_tool_call`, `$mcp_tools_list`, `$mcp_initialize` and others. Properties: `$mcp_parameters` ("the request arguments, redacted"), `$mcp_response` ("the tool result… redacted"), `$mcp_tool_name`, `$mcp_duration_ms`, `$mcp_is_error`, `$mcp_error_message`, `$mcp_intent`, `$mcp_llm_model`.
- Built-in sanitising runs first and cannot be turned off. It targets secrets, not prose. A `beforeSend` can delete properties or drop the event. The distinct id comes from an `identify` callback; before that it is the session id.

### 2.9 Revenue (checked)
- "We currently only support revenue analytics data from Stripe"; Chargebee, Polar and RevenueCat are "coming soon"; Paddle is not listed (https://posthog.com/docs/revenue-analytics/payment-platforms.md).
- Revenue from your own events needs a `revenue` property, "usually in their minor unit"; `currency`, `product` and `subscription_id` are optional (`/docs/revenue-analytics/capture-revenue-events.md`).
- A Paddle warehouse source syncs customers, prices, products, subscriptions, `subscription_history`, transactions, adjustments, `explore_metrics`, events and more (https://posthog.com/docs/data-pipelines/sources/paddle.md).

### 2.10 Region, IP, contract (checked)
- EU hosts: `eu.i.posthog.com` (ingestion and API), `eu-assets.i.posthog.com`, app `eu.posthog.com`. EU organisations default to IP capture off.
- "All PostHog Cloud customers can get a DPA, on any plan. This includes the free plan."

### 2.11 Ad blockers (checked, https://posthog.com/docs/privacy/ad-blockers.md, https://posthog.com/docs/advanced/proxy.md)
- Blockers target the ingestion path. The managed reverse proxy "is free for all PostHog Cloud users" and runs through Cloudflare. `@posthog/next`: **not found** on any page read today.

### 2.12 Changed since the 2 Dec notes
- The 2 Dec notes said nothing of the event-deletion timing ("weekends on PostHog Cloud"). It adds up to a week to the ~two-week backup window.
- The 2 Dec notes did not have the autocapture default for `contenteditable` changes, or the group analytics conflict.
- `$process_person_profile` as a property is not documented for Node; the option is `process_person_profile`.
- Everything else in the 2 Dec notes about PostHog price, retention, cookieless mode, revenue (Stripe only) and backups held.

## 3. Sentry

### 3.1 Price (checked, https://sentry.io/pricing/, https://docs.sentry.io/pricing/)
- Developer (free): 1 user, 5,000 errors, 50 replays, 1 uptime monitor, 1 cron monitor, 5 GB logs, 30-day lookback, email alerts.
- Team: $29 a month monthly or $26 a month billed yearly; 50,000 errors; up to 90-day lookback. **Changed:** the 2 Dec notes gave $26 as the monthly price.

### 3.2 Uptime (checked, https://docs.sentry.io/product/uptime-monitoring/)
- Check every 1, 5, 10, 20 or 30 minutes, or hourly. A check passes on a 2xx answer, so a 503 from `/api/status` fails it. The default is 3 failures in a row before an issue opens.
- Email comes from an alert rule on uptime issues (email is on the free plan). Checking the body is "Early Adopter" only.
- Uptime results are stored in all regions, not only the organisation's (https://docs.sentry.io/organization/data-storage-location/).

### 3.3 Region (checked)
- EU is Frankfurt. "Once selected, your data storage location can't be changed": a new organisation is the only way.

### 3.4 SDK and privacy defaults (checked, https://docs.sentry.io/platforms/javascript/configuration/options.md, https://docs.sentry.io/platforms/javascript/data-management/sensitive-data/)
- The npm registry (`npm view`, 2 Dec) gives `@sentry/nextjs`, `@sentry/nestjs` and `@sentry/node` 11.23.0, each MIT. `@playwright/test` is 1.65.2, Apache-2.0.
- `sendDefaultPii` is deprecated; from v11, `dataCollection` applies, with `userInfo` defaulting to true, and `httpBodies` defaulting to "all types" (request and response bodies). **Changed:** the 2 Dec notes assumed bodies were off.
- `beforeSend` may edit an event or return null to drop it. Breadcrumbs keep 100 by default, and most SDKs add a URL's query string and fragment to a breadcrumb.
- Replay "masks all text and blocks media" by default; "there is currently no PII scrubbing in canvas recordings".
- Next.js setup: replay in `instrumentation-client.ts`; server and edge in `sentry.server.config.ts` and `sentry.edge.config.ts`.
- The NestJS and Node SDK pages were **not read** (npm 403, no NestJS page fetched).

### 3.5 Deletion and contract (checked, https://sentry.io/legal/dpa/)
- There is no per-user delete in the product docs read. The DPA offers an online form for data-subject requests. The DPA is accepted online; no plan restriction was found.

## 4. Paddle Billing (checked, developer.paddle.com)

- Events for revenue: `subscription.created`, `.activated`, `.updated`, `.canceled`, `.past_due`, `.paused`, `.resumed`, `.trialing`; `transaction.paid` ("the earliest point at which you can be sure payment has been captured"), `transaction.completed`, `.payment_failed`, `.revised`. Refunds arrive as `adjustment.created` with action `refund`, and `adjustment.updated` when it is approved or rejected (https://developer.paddle.com/webhooks/overview).
- "Paddle guarantees at-least-once delivery"; "store it when you first process an event, and skip any event with an ID you've already seen" (`event_id`); "We can't guarantee the order of delivery"; use `occurred_at`. Live retries are up to 60 over about two days, and sandbox retries 3 in about two minutes. The handler must answer 200 within 5 seconds (https://developer.paddle.com/webhooks/about/how-webhooks-work, https://developer.paddle.com/webhooks/about/respond-to-webhooks).
- The `Paddle-Signature` header is `ts=…;h1=…`, an HMAC-SHA256 of the timestamp, a colon and the raw body, with the destination's own secret. The default tolerance is 5 seconds. "Don't transform… the raw body" (https://developer.paddle.com/webhooks/about/signature-verification).
- A replay (`POST /notifications/{id}/replay`) creates a new notification "related to the same event_id". Only delivered or failed notifications can be replayed, for up to 90 days (https://developer.paddle.com/api-reference/notifications/replay-notification).
- The Metrics API has MRR, MRR change, active subscribers, checkout conversion, refunds, chargebacks, net revenue, and an Explore endpoint. Amounts are strings in the smallest unit. No beta label was seen (https://developer.paddle.com/api-reference/metrics/overview).
- A subscription carries `items[]` with `price.unit_price` (`amount` as a string in minor units, `currency_code`), `quantity`, and `billing_cycle` (https://developer.paddle.com/webhooks/subscriptions/subscription-updated).
- These facts are Paddle's. The billing slice re-checks them for whichever payment provider it uses.

## 5. Law

Not re-checked in this phase. The legal reading behind the privacy text is kept in the ops records, not in this repo (`docs/public-repo.md`).

## 6. References searched (GitHub, by stars, 2 Dec 2026)

| Repo | Stars | Licence | Last push | Use |
|---|---|---|---|---|
| PostHog/posthog-js (holds `posthog-js` and `posthog-node`) | 715 | MIT (per-package; the repo shows NOASSERTION) | 2 Dec 2026 | The SDKs themselves; in the stack |
| getsentry/sentry-javascript | 8,792 | MIT (per-package; the repo shows NOASSERTION) | 2 Dec 2026 | `@sentry/nextjs`, `@sentry/nestjs`; in the stack |
| PaddleHQ/paddle-node-sdk | 103 | Apache-2.0 (fits AGPL-3.0) | 1 Dec 2026 | Webhook signature check and typed events for the billing slice. Not approved yet; the billing slice asks |
| vercel/next-forge | 7,807 | MIT | 28 May 2026 | Reference only: a monorepo with analytics and observability as their own packages, a pattern for `packages/analytics` |
| PostHog/wizard | 208 | MIT | 2 Dec 2026 | Reference only: PostHog's own setup steps. Not run, since it edits code unasked |
| PostHog/context-mill (PostHog's agent skills) | 73 | none stated | 2 Dec 2026 | Skipped: no licence. Read only, if at all |
| elie222/inbox-zero | 13,206 | other (NOASSERTION) | 2 Dec 2026 | Skipped as code; a large Next.js app with PostHog, for behaviour only |
| clamp-sh/event-schema | 1 | MIT | Apr 2026 | Skipped: too small to trust; the typed-events idea is ours anyway |

Search terms: "posthog nextjs", "typed analytics events typescript", "analytics tracking plan schema", "posthog privacy", "paddle webhook", "sentry nextjs example", "openpanel". No third-party skill is proposed for install, so SkillSpector is not needed.
